import { beforeAll, describe, expect, it } from "vitest";
import { withUser, type Tx } from "@/server/db";
import { createContact } from "@/server/crm/contacts";
import { build, FLOW_TEMPLATES } from "@/lib/flow";
import { FORM_TEMPLATES, readAnswers } from "@/lib/forms";
import { seal } from "@/server/crypto";
import type { AiCall } from "@/server/revenue/ai";
import { attribution, enrollSegment, listSegments, publicForm, publicPage, submitForm } from "@/server/marketing";
import { draftTicketReply, listTickets, myPortals, portalOverview, portalTicket, publicArticle, publicArticles, ticketMessages, ticketStats } from "@/server/service";
import { createDeal } from "@/server/crm/records";
import { addMember, admin, deal, newOrg, newUser, person, type Org } from "./helpers";

let o: Org;
const as = <T,>(fn: (tx: Tx) => Promise<T>, id = o.owner) => withUser(id, fn) as Promise<T>;
const contact = (x: Record<string, unknown>) => as((tx) => createContact(tx, o.ctx, person({ business_ids: [o.a], ...x })));
beforeAll(async () => { o = await newOrg(); });

describe("forms and attribution", () => {
  let form: string, code: string, campaign: string;
  const send = (raw: Record<string, unknown>, visits: Parameters<typeof submitForm>[3] = [], key: string = crypto.randomUUID()) => { const a = readAnswers(FORM_TEMPLATES.consulting.fields, { service: "Automation", description: "Help", ...raw }); if (!a.ok) throw new Error(JSON.stringify(a.errors)); return submitForm(form, key, a.data, visits, null); };
  const find = async (email: string) => (await admin`select c.*, r.email_consent from contacts c join contact_emails e on e.contact_id = c.id left join contact_business_relationships r on r.contact_id = c.id and r.business_id = ${o.a} where e.org_id = ${o.org} and e.email = ${email}`)[0];
  beforeAll(async () => {
    await as(async (tx) => {
      form = (await tx`insert into forms (org_id, business_id, name, template, title, fields) values (${o.org}, ${o.a}, 'Inquiry', 'consulting', 'Hi', ${tx.json(FORM_TEMPLATES.consulting.fields)}) returning id`)[0].id;
      campaign = (await tx`insert into campaigns (org_id, business_id, name, utm, currency) values (${o.org}, ${o.a}, 'Launch', 'launch', 'USD') returning id`)[0].id;
      code = (await tx`insert into campaign_links (org_id, campaign_id, label, destination, source, video_url) values (${o.org}, ${campaign}, 'v', 'https://x.example', 'youtube', 'https://youtu.be/abc') returning code`)[0].code;
    });
  });
  it("is closed until published", async () => {
    expect(await publicForm(form)).toBeNull(); expect(await send({ name: "A", email: "early@x.example" })).toBe("closed");
    await as((tx) => tx`update forms set status = 'active' where id = ${form}`);
    const f = (await publicForm(form))!; expect(f.title).toBe("Hi"); expect(Object.keys(f)).not.toContain("org_id"); expect(Object.keys(f)).not.toContain("notify_id");
  });
  it("creates one contact and company, once per press of the button", async () => {
    for (const [name, form_id] of [["ours", form], ["theirs", crypto.randomUUID()]]) await as(async (tx) => { const [{ id }] = await tx`insert into workflows (org_id, business_id, name, kind, draft) values (${o.org}, ${o.a}, ${name}, 'workflow', ${tx.json(build("form.submitted", [["score", {}]], { match: { form_id } }) as never)}) returning id`; await tx`select app.publish_workflow(${id})`; });
    const key = crypto.randomUUID(), raw = { name: "Ann Lee", email: "ann@shop.example", company: "Shop", website: "shop.example", consent: true };
    expect(await send(raw, [], key)).toBe("saved"); expect(await send(raw, [], key)).toBe("duplicate");
    const c = await find("ann@shop.example"); expect(c).toMatchObject({ first_name: "Ann", last_name: "Lee", lead_status: "new", email_consent: "opted_in" });
    expect((await admin`select count(*)::int as n from form_submissions where contact_id = ${c.id}`)[0].n).toBe(1);
    expect((await admin`select domain from companies where id = ${c.company_id}`)[0].domain).toBe("shop.example");
    // The workflow for this form ran for this contact; the one for another form did not.
    const runs = await admin`select w.name, r.contact_id from workflow_runs r join workflows w on w.id = r.workflow_id where r.org_id = ${o.org}`; expect(runs).toEqual([{ name: "ours", contact_id: c.id }]);
  });
  it("never changes a known contact, and never undoes an opt-out", async () => {
    const id = await contact({ first_name: "Real", last_name: "Name", emails: ["known@x.example"] });
    await admin`update contact_business_relationships set email_consent = 'opted_out' where contact_id = ${id}`;
    await send({ name: "Mallory Fake", email: "known@x.example", consent: true });
    expect(await find("known@x.example")).toMatchObject({ id, first_name: "Real", last_name: "Name", email_consent: "opted_out" });
  });
  it("credits the first or the latest known visit, and says when nothing is known", async () => {
    const day = (n: number) => new Date(Date.now() - n * 864e5).toISOString();
    await send({ name: "Two Visits", email: "two@x.example" }, [{ at: day(20), source: "youtube", link: code }, { at: day(1), source: "newsletter" }]);
    const by = async (model: "first" | "last", dim: "source" | "video" | "campaign") => Object.fromEntries((await as((tx) => attribution(tx, o.ctx, { by: dim, model, days: 90 }))).map((r) => [r.key ?? "unknown", r.people]));
    expect(await by("first", "source")).toMatchObject({ youtube: 1, unknown: 2 }); expect(await by("last", "source")).toMatchObject({ newsletter: 1, unknown: 2 });
    expect(await by("first", "video")).toMatchObject({ "https://youtu.be/abc": 1 }); expect(await by("first", "campaign")).toMatchObject({ Launch: 1 });
  });
  it("counts a person once when they deal with two businesses, with the deal under the known visit", async () => {
    const { id } = await find("two@x.example"), total = async (businessId: string | null) => (await as((tx) => attribution(tx, { ...o.ctx, businessId }, { by: "source", model: "first", days: 90 })));
    const sum = (r: { people: number }[]) => r.reduce((n, x) => n + x.people, 0), before = sum(await total(null));
    await as(async (tx) => { await tx`insert into contact_business_relationships (org_id, contact_id, business_id, relationship) values (${o.org}, ${id}, ${o.b}, 'prospect')`; await createDeal(tx, o.ctx, deal(o, { business_id: o.b, primary_contact_id: id })); });
    const all = await total(null); expect(sum(all)).toBe(before); expect(all.find((r) => r.key === "youtube")).toMatchObject({ people: 1, opportunities: 1 });
    expect(await total(o.b)).toMatchObject([{ key: null, people: 1, opportunities: 1 }]); expect((await total(o.a)).find((r) => r.key === "youtube")).toMatchObject({ people: 1, opportunities: 0 });
  });
  it("counts segments from live rules and hides drafts from the public", async () => {
    await as((tx) => tx`insert into segments (org_id, name, rules) values (${o.org}, 'From form', ${tx.json({ form })}), (${o.org}, 'Opted in', ${tx.json({ form, consent: "opted_in" })})`);
    const s = await as((tx) => listSegments(tx, o.ctx)); expect(s.map((x) => [x.name, x.people])).toEqual([["From form", 3], ["Opted in", 1]]);
    const flow = (await as((tx) => tx`insert into workflows (org_id, business_id, kind, name, draft) values (${o.org}, ${o.a}, 'sequence', 'S', ${tx.json(FLOW_TEMPLATES[Object.keys(FLOW_TEMPLATES).find((k) => FLOW_TEMPLATES[k].kind === "sequence")!].graph as never)}) returning id`))[0].id;
    await expect(as((tx) => enrollSegment(tx, o.ctx, s[0].id, flow))).rejects.toThrow();
    await as((tx) => tx`insert into landing_pages (org_id, business_id, form_id, slug, name, headline) values (${o.org}, ${o.a}, ${form}, ${`p-${o.org.slice(0, 8)}`}, 'P', 'H')`);
    expect(await publicPage(`p-${o.org.slice(0, 8)}`)).toBeNull();
  });
  it("lets only marketing roles change forms", async () => {
    const v = await addMember(o, "read_only", "all"); expect((await as((tx) => tx`update forms set name = 'x' where id = ${form} returning 1`, v.id)).length).toBe(0);
    const b = await addMember(o, "marketing_manager", [o.b]); expect((await as((tx) => tx`select 1 from forms where id = ${form}`, b.id)).length).toBe(0);
  });
});

describe("tickets", () => {
  let box: string, n = 0;
  const receive = (from: string, thread: string, body = "Help") => as(async (tx) => (await tx`select app.receive_email(${box}, ${`m${++n}`}, ${thread}, ${from}, 'Broken', ${body}, now(), null) as r`)[0].r as string | null);
  beforeAll(async () => { box = (await as((tx) => tx`insert into mailboxes (org_id, business_id, provider, address, synced_until) values (${o.org}, ${o.a}, 'local', ${`help-${o.org.slice(0, 6)}@biz.example`}, now()) returning id`))[0].id; });
  it("turns email into tickets only where that is switched on, and never from robots", async () => {
    expect(await receive("stranger@x.example", "t1")).toBeNull();
    await as((tx) => tx`update mailboxes set create_tickets = true where id = ${box}`);
    expect(await receive("no-reply@x.example", "t2")).toBeNull();
    await receive("stranger@x.example", "t1"); await receive("stranger@x.example", "t1", "Still broken");
    const [t] = await as((tx) => listTickets(tx, o.ctx, { q: "Broken" })); expect(t).toMatchObject({ status: "new", source: "email", number: 1 });
    expect((await as((tx) => ticketMessages(tx, t.id))).map((m) => [m.kind, m.body])).toEqual([["customer", "Help"], ["customer", "Still broken"]]);
  });
  it("records an emailed answer when it was sent, then reopens on the next message", async () => {
    const [t] = await as((tx) => listTickets(tx, o.ctx, { q: "Broken" })), [{ thread_id }] = await admin`select thread_id from customer_tickets where id = ${t.id}`;
    const [{ id: out }] = await admin`insert into email_messages (org_id, thread_id, direction, status, from_address, to_address, subject, body) values (${o.org}, ${thread_id}, 'out', 'sending', 'a@b.example', 'stranger@x.example', 'Re', 'Try again') returning id`;
    expect((await as((tx) => listTickets(tx, o.ctx, { id: t.id })))[0]).toMatchObject({ status: "new", first_response_at: null });
    await admin`update email_messages set status = 'sent', sent_at = now() where id = ${out}`;
    expect((await as((tx) => listTickets(tx, o.ctx, { id: t.id })))[0].status).toBe("awaiting"); expect((await as((tx) => ticketStats(tx, o.ctx))).answered).toBe(1);
    await as((tx) => tx`update customer_tickets set status = 'resolved' where id = ${t.id}`); expect((await as((tx) => ticketStats(tx, o.ctx))).resolved).toBe(1);
    await receive("stranger@x.example", "t1", "Again"); const [again] = await as((tx) => listTickets(tx, o.ctx, { id: t.id })); expect(again).toMatchObject({ status: "open", resolved_at: null });
  });
  it("a note does not count as an answer, and staff cannot write as the customer", async () => {
    const c = await contact({ first_name: "N", emails: ["n@x.example"] }), [{ id }] = await as((tx) => tx`insert into customer_tickets (org_id, business_id, subject, contact_id) values (${o.org}, ${o.a}, 'Q', ${c}) returning id`);
    await as((tx) => tx`insert into ticket_messages (org_id, ticket_id, kind, body) values (${o.org}, ${id}, 'note', 'internal')`);
    expect((await as((tx) => listTickets(tx, o.ctx, { id })))[0]).toMatchObject({ status: "new", first_response_at: null });
    await expect(as((tx) => tx`insert into ticket_messages (org_id, ticket_id, kind, body) values (${o.org}, ${id}, 'customer', 'fake')`)).rejects.toMatchObject({ code: "42501" });
  });
  it("follows a contact that is merged into another", async () => {
    const keep = await contact({ first_name: "Keep", emails: ["keep@x.example"] }), gone = await contact({ first_name: "Gone", emails: ["gone@x.example"] });
    const [{ id }] = await as((tx) => tx`insert into customer_tickets (org_id, business_id, subject, contact_id) values (${o.org}, ${o.a}, 'Moves', ${gone}) returning id`);
    await as((tx) => tx`select app.merge_contacts(${keep}, ${gone}, '{}')`); expect((await as((tx) => listTickets(tx, o.ctx, { id })))[0].contact_id).toBe(keep);
  });
  it("gives AI only published articles and treats the customer's words as data", async () => {
    await as((tx) => tx`insert into knowledge_articles (org_id, business_id, title, body, status, visibility) values (${o.org}, ${o.a}, 'Reset broken sync', 'Press reset.', 'published', 'public'), (${o.org}, ${o.a}, 'Broken secret draft', 'Do not tell.', 'draft', 'internal')`);
    const [t] = await as((tx) => listTickets(tx, o.ctx, { q: "Broken" })); await as((tx) => tx`insert into ticket_messages (org_id, ticket_id, kind, body) values (${o.org}, ${t.id}, 'note', 'Internal remark')`);
    await as(async (tx) => { await tx`insert into ai_settings (org_id, enabled) values (${o.org}, true)`; const [{ id }] = await tx`insert into integrations (org_id, provider) values (${o.org}, 'anthropic') returning id`; await tx`select app.set_integration_secret(${id}, ${seal("sk-test-not-real", id)})`; });
    let prompt = ""; const call: AiCall = async (r) => { prompt = r.prompt; return { stop: "end_turn", model: r.model, input: 10, output: 10, parsed: { reply: "Press reset.", used_articles: ["made-up-id"], unsure_about: "" } }; };
    const before = (await admin`select count(*)::int as n from ticket_messages where ticket_id = ${t.id}`)[0].n;
    expect(await draftTicketReply(as, o.ctx, t.id, call)).toEqual({ reply: "Press reset.", articles: [], unsure: "" });
    expect(prompt).toContain("Press reset."); expect(prompt).not.toContain("Do not tell"); expect(prompt).toContain('"internal note"');
    expect((await admin`select count(*)::int as n from ticket_messages where ticket_id = ${t.id}`)[0].n).toBe(before);
    const pub = (await publicArticles(o.a, ""))!; expect(pub.articles.map((a) => a.title)).toEqual(["Reset broken sync"]); expect((await publicArticles(o.a, "sync"))!.articles).toHaveLength(1); expect(await publicArticles(o.b, "")).toBeNull();
    const [{ id: hidden }] = await admin`select id from knowledge_articles where org_id = ${o.org} and status = 'draft'`; expect(await publicArticle(hidden)).toBeNull();
  });
});

describe("customer portal isolation", () => {
  type P = { user: string; contact: string; access: string };
  let ann: P, bob: P, boss: P, other: P, ticket: string, note: string, shared: string, secret: string, noteFile: string;
  const invite = async (c: string, business: string, whole = false, who = o.owner): Promise<P> => {
    const user = await newUser(), hash = crypto.randomUUID();
    await admin`insert into contact_emails (org_id, contact_id, email) values (${o.org}, ${c}, ${`${user}@test.example`})`;
    await as((tx) => tx`select app.invite_to_portal(${c}, ${business}, ${`${user}@test.example`}, ${whole}, ${hash})`, who);
    await expect(as((tx) => tx`select app.accept_portal(${hash})`, await newUser())).rejects.toThrow("another email address");
    return { user, contact: c, access: (await as((tx) => tx`select app.accept_portal(${hash}) as r`, user))[0].r };
  };
  beforeAll(async () => {
    const [{ id: co }] = await as((tx) => tx`insert into companies (org_id, name) values (${o.org}, 'Acme') returning id`); await admin`insert into company_businesses (org_id, company_id, business_id) values (${o.org}, ${co}, ${o.a})`;
    const c = await contact({ first_name: "Ann", company_id: co, business_ids: [o.a, o.b] }), b = await contact({ first_name: "Bob" }), d = await contact({ first_name: "Boss", company_id: co });
    ann = await invite(c, o.a); bob = await invite(b, o.a); boss = await invite(d, o.a, true); other = await invite(c, o.b);
    ticket = (await as((tx) => tx`select app.portal_open_ticket(${ann.access}, 'k', 'My problem', 'Private words') as r`, ann.user))[0].r;
    await as(async (tx) => {
      note = (await tx`insert into ticket_messages (org_id, ticket_id, kind, body) values (${o.org}, ${ticket}, 'note', 'Customer is difficult') returning id`)[0].id;
      const file = async (x: Record<string, unknown>) => (await tx`insert into files ${tx({ org_id: o.org, business_id: o.a, name: "f.txt", size: 2, content: Buffer.from("hi"), ...x })} returning id`)[0].id as string;
      noteFile = await file({ message_id: note }); shared = await file({ contact_id: ann.contact, shared: true }); secret = await file({ contact_id: ann.contact });
    });
  });
  const see = (p: P, a = p.access) => as((tx) => portalOverview(tx, a), p.user), read = (p: P, a = p.access) => as((tx) => portalTicket(tx, a, ticket), p.user), file = (p: P, id: string) => as((tx) => tx`select * from app.portal_file(${id})`, p.user);
  it("shows a customer their own ticket without internal notes", async () => {
    expect((await see(ann))!.tickets.map((t) => t.subject)).toEqual(["My problem"]);
    const t = (await read(ann))!; expect(t.messages.map((m) => m.body)).toEqual(["Private words"]); expect(JSON.stringify(t)).not.toContain("difficult");
  });
  it("gives nothing for another customer's access id, ticket or file", async () => {
    expect((await see(bob))!.tickets).toEqual([]); expect(await see(bob, ann.access)).toBeNull(); expect(await read(bob)).toBeNull(); expect(await read(bob, ann.access)).toBeNull();
    for (const a of [bob.access, ann.access]) await expect(as((tx) => tx`select app.portal_reply(${a}, ${ticket}, 'x')`, bob.user)).rejects.toMatchObject({ code: "42501" });
    await expect(as((tx) => tx`select app.portal_open_ticket(${ann.access}, 'z', 'x', 'x')`, bob.user)).rejects.toMatchObject({ code: "42501" });
    expect(await file(bob, shared)).toHaveLength(0);
    const [{ id: m }] = await admin`select id from ticket_messages where ticket_id = ${ticket} and kind = 'customer'`; await expect(as((tx) => tx`select app.portal_attach(${bob.access}, ${m}, 'a', '\\x00')`, bob.user)).rejects.toMatchObject({ code: "42501" });
  });
  it("shares only files marked as shared, and never files on notes", async () => {
    expect(await file(ann, shared)).toHaveLength(1); expect(await file(ann, secret)).toHaveLength(0); expect(await file(ann, noteFile)).toHaveLength(0);
  });
  it("keeps businesses apart, and widens to colleagues only when that was granted", async () => {
    expect((await see(other))!.tickets).toEqual([]); expect(await read(other)).toBeNull();
    expect((await see(boss))!.tickets).toHaveLength(1); expect(await read(boss)).not.toBeNull();
  });
  it("cannot read any table directly, nor open the staff app", async () => {
    for (const t of ["contacts", "customer_tickets", "ticket_messages", "files", "invoices", "proposals", "portal_access", "organizations", "project_updates"]) expect(await as((tx) => tx`select 1 from ${tx(t)} limit 1`, ann.user), t).toHaveLength(0);
    expect(await as(myPortals, ann.user)).toHaveLength(1);
  });
  it("stops at once when access is removed, and only managers can grant it", async () => {
    const rep = await addMember(o, "read_only", "all"); await expect(invite(bob.contact, o.a, false, rep.id)).rejects.toMatchObject({ code: "42501" });
    await as((tx) => tx`select app.revoke_portal(${ann.access})`); expect(await see(ann)).toBeNull(); expect(await read(ann)).toBeNull(); expect(await file(ann, shared)).toHaveLength(0); expect(await as(myPortals, ann.user)).toEqual([]);
  });
});
