import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withUser, type Tx } from "@/server/db";
import { UserError } from "@/server/errors";
import { runWorkflow, testWorkflow } from "@/server/automation/run";
import type { Deps } from "@/server/automation/steps";
import { createContact } from "@/server/crm/contacts";
import { createDeal, move } from "@/server/crm/records";
import { createWorker } from "@/server/jobs";
import { seal } from "@/server/crypto";
import { build, FLOW_TEMPLATES, type Graph } from "@/lib/flow";
import { addMember, admin, deal, newOrg, person, type Org } from "./helpers";

let o: Org;
beforeAll(async () => { process.env.ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64"); o = await newOrg(); });
afterAll(async () => { await admin.end(); });
const as = <T,>(fn: (tx: Tx) => Promise<T>, u = o.owner) => withUser(u, fn);
async function publish(graph: Graph, x: { business?: string | null; kind?: string; user?: string; org?: Org } = {}) {
  const org = x.org ?? o, u = x.user ?? org.owner;
  return as(async (tx) => { const [{ id }] = await tx`insert into workflows (org_id, business_id, name, kind, draft) values (${org.org}, ${x.business === undefined ? org.a : x.business}, 'W', ${x.kind ?? "workflow"}, ${tx.json(graph as never)}) returning id`; await tx`select app.publish_workflow(${id})`; return id as string; }, u);
}
const runs = (w: string) => admin`select * from workflow_runs where workflow_id = ${w} order by created_at`;
const steps = (r: string) => admin`select node_id, type, status, output, error from workflow_steps where run_id = ${r} order by created_at`;
const go = (run: { id: string; run_as: string }, deps?: Deps) => runWorkflow((fn) => withUser(run.run_as, fn), run.id, deps);
const contact = (x: Record<string, unknown> = {}, org = o) => as((tx) => createContact(tx, org.ctx, person({ first_name: "Ana", emails: [`${crypto.randomUUID()}@client.example`], business_ids: [org.a], ...x })), org.owner);
const mailbox = async (org = o) => (await admin`insert into mailboxes (org_id, business_id, user_id, provider, address) values (${org.org}, ${org.a}, ${org.owner}, 'local', ${`${crypto.randomUUID()}@me.example`}) returning id`)[0].id as string;
const off = (w: string) => admin`update workflows set status = 'paused' where id = ${w}`;

describe("events and runs", () => {
  it("starts once per event, only for matching businesses and settings, and queues durable work", async () => {
    const w = await publish(build("deal.stage_changed", [["update_contact", { lifecycle_stage: "customer" }], ["create_task", { titles: "Kickoff with {{contact.first_name}}\nCollect access" }]], { match: { status: "won" } }));
    const other = await publish(build("deal.stage_changed", [["score", {}]]), { business: o.b });
    const c = await contact(), d = await as((tx) => createDeal(tx, o.ctx, deal(o, { primary_contact_id: c, value: "100" })));
    await as((tx) => move(tx, o.ctx, { id: d, stage_id: o.stage("Proposal"), lost_reason: null })); expect(await runs(w)).toHaveLength(0);
    await as((tx) => move(tx, o.ctx, { id: d, stage_id: o.stage("Won"), lost_reason: null }));
    const [r] = await runs(w); expect(r).toMatchObject({ contact_id: c, deal_id: d, run_as: o.owner, status: "running" }); expect(await runs(other)).toHaveLength(0);
    const worker = createWorker(process.env.DATABASE_ADMIN_URL!, "workflow."); while (await worker.runOne()); await worker.close();
    expect((await runs(w))[0].status).toBe("succeeded"); expect((await admin`select lifecycle_stage from contacts where id = ${c}`)[0].lifecycle_stage).toBe("customer");
    expect((await admin`select title from tasks where deal_id = ${d} order by title`).map((t) => t.title)).toEqual(["Collect access", "Kickoff with Ana"]);
    await go(r as never); expect(await admin`select 1 from tasks where deal_id = ${d}`).toHaveLength(2); // a repeated job changes nothing
    await off(w); await off(other);
  });
  it("does not loop, directly or through another workflow", async () => {
    const a = await publish(build("contact.updated", [["update_contact", { lead_status: "working" }]])), b = await publish(build("contact.updated", [["update_contact", { lead_status: "nurture" }]]));
    const c = await contact(); await as((tx) => tx`update contacts set job_title = 'CTO' where id = ${c}`);
    for (let i = 0; i < 12; i++) for (const r of await admin`select id, run_as from workflow_runs where workflow_id in (${a}, ${b}) and status = 'running'`) await go(r as never);
    const n = (await admin`select 1 from workflow_runs where workflow_id in (${a}, ${b})`).length; expect(n).toBeGreaterThanOrEqual(2); expect(n).toBeLessThanOrEqual(4);
    await off(a); await off(b);
  });
  it("branches on fresh facts, waits without holding anything open, and honors the daily limit", async () => {
    const w = await publish(build("contact.created", [["delay", { amount: "2", unit: "hours" }], { if: { field: "contact.job_title", op: "eq", value: "CEO" }, yes: [["add_tag", { tag: "boss" }]], no: [["add_tag", { tag: "other" }]] }]));
    await admin`update workflows set daily_limit = 1 where id = ${w}`;
    const c = await contact(); await contact(); const list = await runs(w); expect(list).toHaveLength(1); expect((await admin`select limited_at from workflows where id = ${w}`)[0].limited_at).not.toBeNull();
    expect(await go(list[0] as never)).toBeGreaterThan(7000); expect((await runs(w))[0].status).toBe("waiting");
    await as((tx) => tx`update contacts set job_title = 'CEO' where id = ${c}`); await admin`update workflow_runs set resume_at = now() - interval '1 minute' where workflow_id = ${w}`;
    await go(list[0] as never); expect((await runs(w))[0].status).toBe("succeeded");
    expect(await admin`select t.name::text from entity_tags e join tags t on t.id = e.tag_id where e.contact_id = ${c}`).toMatchObject([{ name: "boss" }]); await off(w);
  });
  it("pauses, resumes and asks a person before going on", async () => {
    const w = await publish(build("contact.created", [["approval", { question: "Is {{contact.first_name}} real?" }], ["add_tag", { tag: "checked" }]])); await contact(); const [r] = await runs(w);
    await as((tx) => tx`select app.set_workflow_status(${w}, false)`); await go(r as never); expect(await steps(r.id)).toHaveLength(0);
    await as((tx) => tx`select app.set_workflow_status(${w}, true)`); await go(r as never); expect((await runs(w))[0].status).toBe("approval");
    await go(r as never); expect(await steps(r.id)).toHaveLength(1); expect((await admin`select 1 from notifications where href = ${`/runs/${r.id}`}`).length).toBe(1);
    const rep = await addMember(o, "sales_rep", "all"); await expect(as((tx) => tx`select app.steer_run(${r.id}, 'approve')`, rep.id)).rejects.toThrow("Not permitted");
    await as((tx) => tx`select app.steer_run(${r.id}, 'approve')`); await go(r as never); expect((await runs(w))[0].status).toBe("succeeded"); await off(w);
  });
});

describe("outside actions", () => {
  const target = async (org: Org) => { const [{ id }] = await as((tx) => tx`insert into webhook_targets (org_id, business_id, kind, name, url) values (${org.org}, ${org.a}, 'webhook', 'T', 'https://hooks.example.com/x') returning id`, org.owner); await as((tx) => tx`select app.set_target_secret(${id}, ${seal("s3cret", id)})`, org.owner); return id as string; };
  it("signs calls, retries only a clear refusal, and never repeats an uncertain one", async () => {
    const t = await target(o), w = await publish(build("contact.created", [["webhook", { target_id: t }]])); await contact(); const [r] = await runs(w), keys: string[] = []; let status = 503;
    const post: Deps["post"] = async (_u, body, h) => { keys.push(h["idempotency-key"]); expect(h["x-automojic-signature"]).toMatch(/^sha256=[0-9a-f]{64}$/); expect(JSON.parse(body).facts["contact.first_name"]).toBe("Ana"); return status; };
    expect(await go(r as never, { post })).toBe(60); expect((await runs(w))[0]).toMatchObject({ status: "running", attempts: 1 });
    status = 200; await go(r as never, { post }); expect((await runs(w))[0].status).toBe("succeeded"); expect(new Set(keys).size).toBe(1); await go(r as never, { post }); expect(keys).toHaveLength(2);
    await contact(); const r2 = (await runs(w))[1]; await go(r2 as never, { post: async () => { throw new Error("socket closed"); } });
    expect((await runs(w))[1]).toMatchObject({ status: "failed", error: expect.stringContaining("may still have received") });
    await as((tx) => tx`select app.steer_run(${r2.id}, 'retry')`); await go(r2 as never, { post }); expect((await runs(w))[1].status).toBe("succeeded");
    await contact(); const r3 = (await runs(w))[2]; // a worker died in the middle of the call
    await admin`insert into workflow_steps (org_id, run_id, node_id, type, status, created_at) values (${o.org}, ${r3.id}, 's1', 'webhook', 'running', now() - interval '1 hour')`; const before = keys.length;
    await go(r3 as never, { post }); expect((await runs(w))[2]).toMatchObject({ status: "failed", error: expect.stringContaining("interrupted") }); expect(keys).toHaveLength(before); await off(w);
  });
  it("never leaves a demonstration workspace", async () => {
    const d = await newOrg(), t = await target(d); await admin`update organizations set is_demo = true where id = ${d.org}`;
    const w = await publish(build("contact.created", [["webhook", { target_id: t }]]), { org: d }); await contact({}, d); const [r] = await runs(w); let called = false;
    await go(r as never, { post: async () => { called = true; return 200; } }); expect(called).toBe(false); expect((await runs(w))[0].status).toBe("failed");
  });
  it("accepts an incoming call only with the right secret, and once per key", async () => {
    const w = await publish(FLOW_TEMPLATES.consulting_lead.graph); await mailbox(); await as((tx) => tx`select app.set_workflow_hook(${w}, 'hash')`);
    const hit = (hash: string, key: string) => admin.begin(async (tx) => { await tx`select set_config('role','anon',true)`; return (await tx`select app.receive_hook(${w}, ${hash}, ${key}, ${tx.json({ name: "Lena Ortiz", email: "Lena@inquiry.example", company: "Ortiz Labs" })}) as r`)[0].r; });
    expect(await hit("wrong", "1")).toBe("unknown"); expect(await hit("hash", "1")).toBe("accepted"); expect(await hit("hash", "1")).toBe("ignored");
    const [r] = await runs(w); await go(r as never); const [done] = await runs(w); expect(done.error).toBeNull(); expect(done.status).toBe("succeeded");
    const [c] = await admin`select c.*, co.name as company from contacts c join companies co on co.id = c.company_id where c.id = ${done.contact_id}`; expect(c).toMatchObject({ first_name: "Lena", last_name: "Ortiz", primary_email: "lena@inquiry.example", company: "Ortiz Labs" }); expect(c.lead_score).not.toBeNull();
    expect((await admin`select title from deals where id = ${done.deal_id}`)[0].title).toBe("Consulting inquiry from Lena Ortiz"); expect(await admin`select 1 from tasks where contact_id = ${c.id}`).toHaveLength(1);
    expect(await admin`select m.status, m.body from email_messages m join email_threads t on t.id = m.thread_id where t.contact_id = ${c.id}`).toMatchObject([{ status: "draft", body: expect.stringContaining("Hi Lena") }]); await off(w);
  });
});

describe("sequences", () => {
  const start = (w: string, c: string, u = o.owner) => as((tx) => tx`select app.start_workflow(${w}, ${tx.json({ contact_id: c })}) as id`, u).then((r) => r[0].id as string | null);
  const draftOf = (c: string) => admin`select m.* from email_messages m join email_threads t on t.id = m.thread_id where t.contact_id = ${c} and m.direction = 'out' order by m.created_at`;
  it("enrolls a contact once, waits for approval, and stops when the contact replies", async () => {
    await admin`update mailboxes set status = 'disconnected' where org_id = ${o.org}`; const box = await mailbox();
    const w = await publish(FLOW_TEMPLATES.outreach.graph, { kind: "sequence" }), c = await contact({ company_id: (await admin`insert into companies (org_id, name) values (${o.org}, 'Acme') returning id`)[0].id });
    const id = (await start(w, c))!; expect(id).toBeTruthy(); expect(await start(w, c)).toBeNull(); const run = { id, run_as: o.owner };
    await go(run); let [m] = await draftOf(c); expect(m).toMatchObject({ status: "draft", subject: "A question about Acme" }); expect(m.body).toContain("/u/"); expect((await runs(w))[0].status).toBe("approval");
    await as((tx) => tx`select app.approve_email(${m.id})`); await admin`update email_messages set status = 'sent', sent_at = now() where id = ${m.id}`;
    expect(await admin`select 1 from background_jobs where kind = 'workflow.run' and payload->>'run_id' = ${id} and status = 'queued'`).not.toHaveLength(0);
    expect(await go(run)).toBeGreaterThan(3600); await admin`update workflow_runs set resume_at = now() where id = ${id}`; await go(run);
    m = (await draftOf(c))[1]; expect(m.status).toBe("draft"); expect(m.thread_id).toBe((await draftOf(c))[0].thread_id);
    const from = (await admin`select primary_email::text as e from contacts where id = ${c}`)[0].e; await as((tx) => tx`select app.receive_email(${box}, 'x1', 'th1', ${from}, 'Re', 'Yes please', now(), null)`);
    expect((await runs(w))[0]).toMatchObject({ status: "canceled", error: "The contact replied" }); expect((await draftOf(c))[1].status).toBe("canceled"); await go(run); expect(await draftOf(c)).toHaveLength(2); expect(await start(w, c)).toBeTruthy();
  });
  it("stops on opt-out, a booked meeting, a bounce, an archived contact and a closed deal", async () => {
    const w = await publish(build("manual", [["delay", { amount: "1", unit: "days" }], ["add_tag", { tag: "x" }]]), { kind: "sequence" });
    const cases: [string, (c: string) => Promise<unknown>][] = [
      ["The contact opted out", async (c) => { const [{ t }] = await admin`select unsubscribe_token as t from contact_business_relationships where contact_id = ${c}`; return admin.begin(async (tx) => { await tx`select set_config('role','anon',true)`; expect((await tx`select app.unsubscribe(${t}) as n`)[0].n).toBe("A"); }); }],
      ["A meeting was booked", (c) => as((tx) => tx`insert into meetings (org_id, business_id, contact_id, title, starts_at, ends_at) values (${o.org}, ${o.a}, ${c}, 'Call', now() + interval '1 day', now() + interval '25 hours')`)],
      ["The address bounced", async (c) => admin`insert into suppressions (org_id, email, reason) select ${o.org}, primary_email, 'bounced' from contacts where id = ${c}`], ["The contact was archived", (c) => as((tx) => tx`update contacts set archived_at = now() where id = ${c}`)],
      ["The deal was closed", async (c) => { const d = await as((tx) => createDeal(tx, o.ctx, deal(o, { primary_contact_id: c }))); await as((tx) => move(tx, o.ctx, { id: d, stage_id: o.stage("Lost"), lost_reason: "Price" })); }]];
    for (const [why, act] of cases) { const c = await contact(), id = await start(w, c); await act(c); expect((await admin`select status, error from workflow_runs where id = ${id}`)[0], why).toMatchObject({ status: "canceled", error: why }); }
  });
  it("keeps the do-not-email list and the daily sending limit", async () => {
    const box = await mailbox(), c = await contact(), from = (await admin`select address::text as a from mailboxes where id = ${box}`)[0].a, to = (await admin`select primary_email::text as e from contacts where id = ${c}`)[0].e;
    const draft = async () => { const [{ id: t }] = await admin`insert into email_threads (org_id, business_id, mailbox_id, contact_id) values (${o.org}, ${o.a}, ${box}, ${c}) returning id`; return (await as((tx) => tx`insert into email_messages (org_id, thread_id, direction, status, from_address, to_address, subject, body) values (${o.org}, ${t}, 'out', 'draft', ${from}, ${to}, 'S', 'B') returning id`))[0].id as string; };
    await admin`update mailboxes set daily_limit = 1 where id = ${box}`; const [a, b, x] = [await draft(), await draft(), await draft()];
    for (const m of [a, b]) await as((tx) => tx`select app.approve_email(${m})`); expect(await as((tx) => tx`select * from app.claim_email(${a})`)).toHaveLength(1); expect(await as((tx) => tx`select * from app.claim_email(${b})`)).toHaveLength(0);
    expect((await admin`select status, error from email_messages where id = ${b}`)[0]).toMatchObject({ status: "queued", error: expect.stringContaining("daily sending limit") });
    expect((await as((tx) => tx`select app.record_bounce(${box}, 'stranger@nowhere.example') as r`))[0].r).toBe(false); await admin`insert into suppressions (org_id, email, reason) values (${o.org}, ${to}, 'manual')`;
    await expect(as((tx) => tx`select app.approve_email(${x})`)).rejects.toThrow("do-not-email");
  });
});

describe("schedules, templates and access", () => {
  it("works out the next time in the business's zone, across a clock change", async () => {
    const at = async (c: object, tz: string, from: string) => new Date((await admin`select app.next_schedule(${admin.json(c as never)}, ${tz}, ${from}) as t`)[0].t).toISOString();
    expect(await at({ every: "day", at: "09:00" }, "America/New_York", "2026-03-07T15:00:00Z")).toBe("2026-03-08T13:00:00.000Z"); expect(await at({ every: "weekday", at: "09:00" }, "UTC", "2026-12-18T10:00:00Z")).toBe("2026-12-21T09:00:00.000Z");
    expect(await at({ every: "month", at: "08:00", day: "28" }, "UTC", "2026-12-28T08:00:00Z")).toBe("2027-01-28T08:00:00.000Z");
  });
  it("runs overdue invoices and quiet deals once", async () => {
    const inv = await publish(FLOW_TEMPLATES.overdue_invoice.graph), stalled = await publish(FLOW_TEMPLATES.stalled_deal.graph), c = await contact();
    const d = await as((tx) => createDeal(tx, o.ctx, deal(o, { primary_contact_id: c, title: "Quiet" }))); await admin`update deals set last_activity_at = now() - interval '20 days' where id = ${d}`;
    await admin`insert into invoices (org_id, business_id, contact_id, number, status, currency, issued_on, due_on, subtotal_minor) values (${o.org}, ${o.a}, ${c}, 'INV-9', 'sent', 'USD', current_date - 30, current_date - 9, 5000)`;
    await admin`select app.workflow_tick()`; await admin`select app.workflow_tick()`; expect(await runs(inv)).toHaveLength(1); expect(await runs(stalled)).toHaveLength(1);
    await admin`update mailboxes set status = 'connected' where org_id = ${o.org}`; await admin`delete from suppressions where org_id = ${o.org}`;
    for (const w of [inv, stalled]) { const [r] = await runs(w); await go(r as never); const [x] = await runs(w); expect(x.error).toBeNull(); expect(x.status).toBe("succeeded"); }
    expect((await steps((await runs(stalled))[0].id)).find((s) => s.type === "ai")!.output).toEqual({ skipped: "AI is turned off" }); await off(inv); await off(stalled);
  });
  it("tests a draft without changing or sending anything", async () => {
    const c = await contact(), [{ id }] = await as((tx) => tx`insert into workflows (org_id, business_id, name, draft) values (${o.org}, ${o.a}, 'T', ${tx.json(FLOW_TEMPLATES.onboarding.graph as never)}) returning id`);
    const n = async () => (await admin`select (select count(*) from tasks where org_id = ${o.org}) as t, (select count(*) from email_messages where org_id = ${o.org}) as m, (select lifecycle_stage from contacts where id = ${c}) as l`)[0], before = await n();
    const r = await as((tx) => testWorkflow(tx, o.ctx, { workflow_id: id, contact_id: c, company_id: null, deal_id: null, payload: null })); expect(await n()).toEqual(before);
    const s = await steps(r); expect(s).toHaveLength(6); expect(s.every((x) => x.status === "skipped")).toBe(true); expect(JSON.stringify(s)).toContain("Hi Ana");
  });
  it("runs with the publisher's rights, and keeps members of one business inside it", async () => {
    const m = await addMember(o, "sales_manager", [o.a]);
    await expect(publish(build("contact.created", [["score", {}]]), { business: null, user: m.id })).rejects.toThrow(); await expect(publish(build("contact.created", [["score", {}]]), { business: o.b, user: m.id })).rejects.toThrow();
    const w = await publish(build("contact.created", [["assign_owner", { owner_id: o.owner }]]), { user: m.id }); await contact(); const [r] = await runs(w); expect(r.run_as).toBe(m.id);
    await admin`delete from memberships where user_id = ${m.id}`; await go(r as never); expect((await admin`select owner_id from contacts where id = ${r.contact_id}`)[0].owner_id).toBeNull(); await off(w);
    await expect(as((tx) => tx`update workflows set status = 'active' where id = ${w}`)).rejects.toThrow(/permission denied/); expect(UserError).toBeDefined();
    const rival = await newOrg(); await expect(as((tx) => tx`select app.publish_workflow(${w})`, rival.owner)).rejects.toThrow("Not permitted"); await expect(as((tx) => tx`select app.start_workflow(${w}, '{}')`, rival.owner)).rejects.toThrow("Not permitted");
  });
});
