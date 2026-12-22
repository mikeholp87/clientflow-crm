import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { withUser, type Tx } from "@/server/db";
import { receiveCal } from "@/server/comms/booking";
import { createDraft, sendEmail, syncMailbox } from "@/server/comms/email";
import { gmailProvider, ReconnectError, SendError, type Incoming, type Provider } from "@/server/comms/providers";
import { open, seal } from "@/server/crypto";
import { createContact } from "@/server/crm/contacts";
import { addMember, admin, newOrg, newUser, person, type Org } from "./helpers";

let o: Org, box: string, contact: string;
const as = <T,>(fn: (tx: Tx) => Promise<T>) => withUser(o.owner, fn) as Promise<T>;
beforeAll(async () => {
  o = await newOrg();
  await as(async (tx) => {
    box = (await tx`insert into mailboxes (org_id, business_id, provider, address, synced_until) values (${o.org}, ${o.a}, 'local', 'me@biz.example', now() - interval '1 hour') returning id`)[0].id;
    contact = await createContact(tx, o.ctx, person({ first_name: "Pat", emails: ["pat@c.example"], business_ids: [o.a] }));
  });
});
const draft = (x = {}) => as((tx) => createDraft(tx, o.ctx, { contact_id: contact, mailbox_id: box, subject: "Hello {{first_name}}", body: "Hi", send_after: null, cancel_on_reply: false, ...x }));
const approve = (id: string) => as((tx) => tx`select app.approve_email(${id})`);
const get = async (id: string) => (await admin`select * from email_messages where id = ${id}`)[0];
const fake = (send: Provider["send"], inbox: Incoming[] = []) => async (): Promise<Provider> => ({ send, fetchSince: async () => inbox });
const ok = () => vi.fn<Provider["send"]>(async (m) => ({ externalId: `x${m.id}`, threadId: `t${m.id}`, messageId: `m${m.id}` }));

describe("approval", () => {
  it("cannot be bypassed: people can only write drafts", async () => {
    const { id, thread_id } = await draft();
    expect((await get(id)).subject).toBe("Hello Pat");
    await expect(as((tx) => tx`update email_messages set status = 'queued' where id = ${id}`)).rejects.toMatchObject({ code: "42501" });
    await expect(as((tx) => tx`insert into email_messages (org_id, thread_id, direction, status, from_address, to_address) values (${o.org}, ${thread_id}, 'out', 'queued', 'me@biz.example', 'pat@c.example')`)).rejects.toMatchObject({ code: "42501" });
    const send = ok(); await sendEmail(as, id, fake(send)); expect(send).not.toHaveBeenCalled(); expect((await get(id)).status).toBe("draft");
  });
  it("refuses opt-outs, strangers' addresses, unfilled placeholders and demonstration workspaces", async () => {
    await expect(approve((await draft({ body: "Hi {{company}}" })).id)).rejects.toThrow("placeholders");
    await expect(approve((await draft({ to_address: "other@c.example" })).id)).rejects.toThrow("does not belong");
    const { id } = await draft();
    await admin`update contact_business_relationships set email_consent = 'opted_out' where contact_id = ${contact}`; await expect(approve(id)).rejects.toThrow("opted out"); await admin`update contact_business_relationships set email_consent = 'unknown' where contact_id = ${contact}`;
    await admin`update organizations set is_demo = true where id = ${o.org}`; await expect(approve(id)).rejects.toThrow("Demonstration"); await admin`update organizations set is_demo = false where id = ${o.org}`;
  });
  it("needs permission in that business", async () => {
    const { id } = await draft(), other = await addMember(o, "sales_rep", [o.b]), reader = await addMember(o, "read_only", "all");
    for (const m of [other, reader]) { await expect(withUser(m.id, (tx) => tx`select app.approve_email(${id})`)).rejects.toMatchObject({ code: "42501" }); await withUser(m.id, async (tx) => expect((await tx`select 1 from email_messages`).length).toBe(0)); }
  });
});
describe("sending", () => {
  it("sends once, records it, and ignores repeats", async () => {
    const { id } = await draft(); await approve(id); const send = ok();
    await Promise.all([sendEmail(as, id, fake(send)), sendEmail(as, id, fake(send)).catch(() => {})]); await sendEmail(as, id, fake(send));
    expect(send).toHaveBeenCalledTimes(1); expect(["sent", "failed"]).toContain((await get(id)).status);
    expect((await admin`select 1 from background_jobs where payload->>'message_id' = ${id}`).length).toBe(1);
  });
  it("records activity and the contact date on success", async () => {
    const { id } = await draft({ subject: "Recorded" }); await approve(id); await sendEmail(as, id, fake(ok()));
    expect(await get(id)).toMatchObject({ status: "sent", error: null }); expect((await admin`select 1 from activities where contact_id = ${contact} and subject = 'Email sent: Recorded'`).length).toBe(1);
    expect((await admin`select last_contacted_at from contacts where id = ${contact}`)[0].last_contacted_at).not.toBeNull();
  });
  it("never resends when delivery is uncertain, but retries a definite rate limit", async () => {
    const a = await draft(); await approve(a.id); await sendEmail(as, a.id, fake(async () => { throw new Error("socket hang up"); }));
    expect(await get(a.id)).toMatchObject({ status: "failed" }); expect((await get(a.id)).error).toContain("Delivery is unknown");
    const b = await draft(); await approve(b.id); await expect(sendEmail(as, b.id, fake(async () => { throw new SendError("limit", true, true); }))).rejects.toThrow("limit"); expect((await get(b.id)).status).toBe("queued");
    const send = ok(); await sendEmail(as, b.id, fake(send)); expect((await get(b.id)).status).toBe("sent");
  });
  it("cancels if the contact opts out after approval", async () => {
    const { id } = await draft(); await approve(id); await admin`update contact_business_relationships set email_consent = 'opted_out' where contact_id = ${contact}`;
    const send = ok(); await sendEmail(as, id, fake(send)); await admin`update contact_business_relationships set email_consent = 'unknown' where contact_id = ${contact}`;
    expect(send).not.toHaveBeenCalled(); expect(await get(id)).toMatchObject({ status: "canceled" });
  });
  it("marks a revoked mailbox for reconnection", async () => {
    const { id } = await draft(); await approve(id); await sendEmail(as, id, async () => { throw new ReconnectError("revoked"); });
    expect((await admin`select status from mailboxes where id = ${box}`)[0].status).toBe("needs_reconnect"); await admin`update mailboxes set status = 'connected' where id = ${box}`;
  });
});
describe("receiving", () => {
  it("scenario 7: a reply cancels waiting follow-ups, keeps others, and stores mail from known people only", async () => {
    const later = new Date(Date.now() + 864e5), follow = await draft({ send_after: later, cancel_on_reply: true }), keep = await draft({ send_after: later }); await approve(follow.id); await approve(keep.id);
    const at = new Date(Date.now() + 1000), mail = (externalId: string, from: string): Incoming => ({ externalId, threadId: "ext-thread", from, subject: "Re: Hello", body: "Yes", at, messageId: externalId });
    const inbox = [mail("in1", "pat@c.example"), mail("in2", "stranger@elsewhere.example")];
    expect(await syncMailbox(as, box, fake(ok(), inbox))).toBe(1); expect(await syncMailbox(as, box, fake(ok(), inbox))).toBe(0);
    expect(await get(follow.id)).toMatchObject({ status: "canceled", error: "Canceled because the contact replied" }); expect((await get(keep.id)).status).toBe("queued");
    expect((await admin`select 1 from email_messages where from_address = 'stranger@elsewhere.example'`).length).toBe(0); expect((await admin`select 1 from notifications where user_id = ${o.owner} and title = 'Reply from pat@c.example'`).length).toBe(1);
  });
});
describe("secrets", () => {
  it("are encrypted, bound to their mailbox, and unreadable by query", async () => {
    const s = seal("token", box); expect(s).not.toContain("token"); expect(open(s, box)).toBe("token"); expect(() => open(s, "other")).toThrow(); expect(() => open(s.replace(/.$/, (c) => (c === "A" ? "B" : "A")).replace(/\.(.)/, (_, c) => `.${c === "A" ? "B" : "A"}`), box)).toThrow();
    await expect(as((tx) => tx`select * from mailbox_secrets`)).rejects.toMatchObject({ code: "42501" }); const other = await addMember(o, "sales_rep", [o.a]);
    await expect(withUser(other.id, (tx) => tx`select app.set_mailbox_secret(${box}, 'x')`)).rejects.toMatchObject({ code: "42501" });
    const outsider = await newUser(); await as((tx) => tx`select app.set_mailbox_secret(${box}, ${s})`); await withUser(outsider, async (tx) => expect((await tx`select app.mailbox_secret(${box}) as c`)[0].c).toBeNull());
  });
});
describe("Gmail adapter against a fake Google", () => {
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
  it("sends a well-formed message, reads mail, and classifies failures", async () => {
    const calls: [string, RequestInit | undefined][] = []; let sendStatus = 200;
    const http = (async (u: string, i?: RequestInit) => { calls.push([u, i]); if (u.includes("/token")) return json({ access_token: "at" }); if (u.endsWith("/send")) return json({ id: "g1", threadId: "gt" }, sendStatus); if (u.includes("format=metadata")) return json({ payload: { headers: [{ name: "Message-ID", value: "<abc@mail>" }] } });
      if (u.includes("/messages?")) return json({ messages: [{ id: "g2" }] }); return json({ threadId: "gt", internalDate: "1700000000000", payload: { mimeType: "multipart/alternative", headers: [{ name: "From", value: "Pat <Pat@C.example>" }, { name: "Subject", value: "Re" }], parts: [{ mimeType: "text/html", body: { data: Buffer.from("<p>Hi &amp; bye</p>").toString("base64url") } }] } }); }) as unknown as typeof fetch;
    const g = gmailProvider("rt", http), m = { id: "1", from: "me@b.example", to: "pat@c.example", subject: "Héllo", body: "ข้อความ", threadId: "gt", inReplyTo: "prev@mail" };
    expect(await g.send(m)).toEqual({ externalId: "g1", threadId: "gt", messageId: "abc@mail" });
    const raw = Buffer.from(JSON.parse(calls.find(([u]) => u.endsWith("/send"))![1]!.body as string).raw, "base64url").toString(); expect(raw).toContain("In-Reply-To: <prev@mail>"); expect(raw).toContain("Subject: =?UTF-8?B?"); expect(Buffer.from(raw.split("\r\n\r\n")[1], "base64").toString()).toBe("ข้อความ");
    expect((await g.fetchSince(new Date(0)))[0]).toMatchObject({ from: "pat@c.example", body: "Hi & bye", threadId: "gt" });
    await expect(g.send({ ...m, subject: "x\r\nBcc: evil@x.example" })).rejects.toThrow("Line breaks");
    sendStatus = 400; await expect(g.send(m)).rejects.toMatchObject({ definite: true, retry: false }); sendStatus = 429; await expect(g.send(m)).rejects.toMatchObject({ retry: true }); sendStatus = 503; await expect(g.send(m)).rejects.toMatchObject({ definite: false });
    await expect(gmailProvider("rt", (async () => json({ error: "invalid_grant" }, 400)) as unknown as typeof fetch).fetchSince(new Date())).rejects.toBeInstanceOf(ReconnectError);
  });
});
describe("Cal.com webhook", () => {
  it("checks the signature, creates the contact and meeting once, reschedules and cancels", async () => {
    const [{ id }] = await as((tx) => tx`insert into webhook_endpoints (org_id, business_id, kind) values (${o.org}, ${o.a}, 'cal') returning id`); await as((tx) => tx`select app.set_webhook_secret(${id}, ${seal("shh", id)})`);
    const send = (triggerEvent: string, p: object, secret = "shh") => { const body = JSON.stringify({ triggerEvent, payload: { uid: "u1", title: "Discovery call", startTime: "2027-01-05T10:00:00Z", endTime: "2027-01-05T10:30:00Z", attendees: [{ email: "new@lead.example", name: "New Lead" }], ...p } }); return receiveCal(id, body, createHmac("sha256", secret).update(body).digest("hex")); };
    expect(await send("BOOKING_CREATED", {}, "wrong")).toEqual([401, "bad signature"]); expect(await receiveCal(crypto.randomUUID(), "{}", "")).toEqual([404, "unknown"]);
    expect(await send("BOOKING_CREATED", {})).toEqual([200, "saved"]); expect(await send("BOOKING_CREATED", {})).toEqual([200, "duplicate"]);
    expect(await send("BOOKING_RESCHEDULED", { uid: "u2", rescheduleUid: "u1", startTime: "2027-01-06T10:00:00Z", endTime: "2027-01-06T10:30:00Z" })).toEqual([200, "saved"]);
    const rows = () => admin`select m.external_id, m.status, m.starts_at, c.full_name from meetings m join contacts c on c.id = m.contact_id where m.org_id = ${o.org}`;
    expect([...(await rows())]).toEqual([{ external_id: "u2", status: "scheduled", starts_at: new Date("2027-01-06T10:00:00Z"), full_name: "New Lead" }]);
    expect(await send("BOOKING_CANCELLED", { uid: "u2" })).toEqual([200, "canceled"]); expect((await rows())[0].status).toBe("canceled"); expect(await send("MEETING_ENDED", {})).toEqual([200, "ignored"]);
  });
});
