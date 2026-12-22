import { readFileSync } from "node:fs";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GET, PATCH, POST, PUT } from "@/app/api/v1/[...path]/route";
import { DELETE as MCP_DELETE, GET as MCP_GET, POST as MCP_POST } from "@/app/api/mcp/route";
import { openapi } from "@/server/api/call";
import { mintKey } from "@/server/api/keys";
import { ENDPOINTS } from "@/server/api/endpoints";
import { sendEvent } from "@/server/automation/events";
import { createContact } from "@/server/crm/contacts";
import { createDeal, createTask, move } from "@/server/crm/records";
import { sql, withUser, type Tx } from "@/server/db";
import { testConnection } from "@/server/integrations";
import { createWorker } from "@/server/jobs";
import { loadContext } from "@/server/access";
import { nextRun, REPORTS, reportCsv, runReport, runScheduled } from "@/server/reports";
import { reportPdf } from "@/server/revenue/pdf";
import { seal } from "@/server/crypto";
import { SCOPES, type ApiScope } from "@/lib/api-scopes";
import { reportSpec, SOURCES, type ReportSpec } from "@/lib/report-spec";
import { addMember, admin, deal, newOrg, newUser, person, type Org } from "./helpers";

const ALL = Object.keys(SCOPES) as ApiScope[];
async function key(o: Org, scopes: ApiScope[], x: { user?: string; business?: string; expires?: Date } = {}) {
  const { token, ...stored } = mintKey();
  await withUser(x.user ?? o.owner, (tx) => tx`insert into api_keys (org_id, business_id, name, scopes, expires_at, prefix, token_hash) values (${o.org}, ${x.business ?? null}, 'Test key', ${scopes}, ${x.expires ?? null}, ${stored.prefix}, ${stored.token_hash})`);
  return token;
}
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
async function api(token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json; headers: Headers }> {
  const url = new URL(`http://localhost/api/v1${path}`), run = { GET, POST, PATCH, PUT }[method]!;
  const r = await run(new Request(url, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { "content-type": "application/json" } : {}), ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ path: url.pathname.slice(8).split("/") }) });
  return { status: r.status, body: await r.json(), headers: r.headers };
}
afterAll(async () => { await admin.end(); await sql.end(); });

describe("API authorization", () => {
  let o: Org, other: Org, contactA: string, contactB: string;
  beforeAll(async () => {
    [o, other] = [await newOrg(), await newOrg()];
    [contactA, contactB] = await withUser(o.owner, async (tx) => [await createContact(tx, o.ctx, person({ first_name: "Ana", emails: ["ana@one.example"], business_ids: [o.a] })), await createContact(tx, o.ctx, person({ first_name: "Ben", emails: ["ben@one.example"], business_ids: [o.b] }))]);
  });
  it("refuses callers without a working key", async () => {
    const good = await key(o, ["contacts.read"]), gone = await key(o, ["contacts.read"]), old = await key(o, ["contacts.read"]);
    await withUser(o.owner, (tx) => tx`delete from api_keys where prefix = ${gone.slice(0, 10)}`);
    await admin`update api_keys set expires_at = now() - interval '1 minute' where prefix = ${old.slice(0, 10)}`;
    expect((await api(good, "GET", "/contacts")).status).toBe(200);
    for (const t of [null, "nonsense", `amj_${"x".repeat(43)}`, gone, old]) expect((await api(t, "GET", "/contacts")).status).toBe(401);
    expect((await api(null, "GET", `/contacts?key=${good}`)).status).toBe(401);
    expect((await api(null, "GET", "/contacts", undefined, { cookie: `token=${good}` })).status).toBe(401);
    expect((await api(null, "GET", "/contacts")).headers.get("www-authenticate")).toBe("Bearer");
  });
  it("allows only the scopes of the key, for every endpoint", async () => {
    const none = await key(o, ["products.read"]), id = crypto.randomUUID();
    for (const e of ENDPOINTS.filter((x) => x.scopes.some((s) => s !== "products.read"))) {
      const r = await api(none, e.method, e.path.replace(/\{\w+\}/g, id), e.method === "GET" ? undefined : {});
      expect([e.path, r.status]).toEqual([e.path, 403]); expect(r.body.error.message).toContain("scope");
    }
    const reader = await key(o, ["contacts.read"]);
    expect((await api(reader, "POST", "/contacts", { first_name: "No" })).status).toBe(403);
    expect((await api(reader, "PATCH", `/contacts/${contactA}`, { city: "Lisbon" })).status).toBe(403);
  });
  it("keeps a business key inside its business, and a workspace key inside its workspace", async () => {
    const a = await key(o, ALL, { business: o.a }), foreign = await key(other, ALL);
    await withUser(o.owner, async (tx) => { await createDeal(tx, o.ctx, deal(o, { title: "In A" })); await createDeal(tx, o.ctx, deal(o, { title: "In B", business_id: o.b })); await createTask(tx, o.ctx, { title: "No business", description: "", priority: "medium", due_at: null, assignee_id: null, business_id: null, contact_id: null, company_id: null, deal_id: null }); });
    expect((await api(a, "GET", "/contacts")).body.data.map((c: Json) => c.id)).toEqual([contactA]);
    expect((await api(a, "GET", `/contacts/${contactB}`)).status).toBe(404);
    expect((await api(a, "PATCH", `/contacts/${contactB}`, { city: "X" })).status).toBe(404);
    expect((await api(a, "GET", "/deals")).body.data.map((d: Json) => d.title)).toEqual(["In A"]);
    expect((await api(a, "GET", "/tasks")).body.total).toBe(0);
    expect((await api(a, "GET", "/me")).body.businesses.map((b: Json) => b.id)).toEqual([o.a]);
    expect((await api(a, "POST", "/deals", { title: "Sneaky", business_id: o.b })).status).toBeGreaterThanOrEqual(400);
    expect((await api(a, "GET", "/reports/pipeline_value")).body.rows.reduce((n: number, r: Json) => n + r.deals, 0)).toBe(1);
    expect((await api(foreign, "GET", "/contacts")).body.total).toBe(0);
    expect((await api(foreign, "GET", `/contacts/${contactA}`)).status).toBe(404);
  });
  it("never gives a key more than the person who made it, now or later", async () => {
    const m = await addMember(o, "admin", "all"), k = await key(o, ["contacts.read", "deals.read"], { user: m.id });
    expect((await api(k, "GET", "/deals")).status).toBe(200);
    await withUser(o.owner, (tx) => tx`insert into member_permissions (org_id, user_id, permission, allowed) values (${o.org}, ${m.id}, 'deals.read', false)`);
    expect((await api(k, "GET", "/deals")).status).toBe(403);
    expect((await api(k, "GET", "/contacts")).status).toBe(200);
    await admin`delete from memberships where org_id = ${o.org} and user_id = ${m.id}`;
    expect((await api(k, "GET", "/contacts")).status).toBe(401);
    const rep = await addMember(o, "sales_rep", [o.a]);
    await expect(key(o, ["contacts.read"], { user: rep.id })).rejects.toThrow(/row-level security/);
  });
  it("cannot send email, see keys, change members or queue jobs, even straight in SQL", async () => {
    const token = await key(o, ALL), [k] = await admin`select id, org_id as org, user_id as "user", name, scopes, business_id as business from api_keys where prefix = ${token.slice(0, 10)}`;
    const as = <T,>(fn: (tx: Tx) => Promise<T>) => withUser(o.owner, fn, k as never);
    expect(await as((tx) => tx`select id from api_keys`)).toHaveLength(0);
    expect(await as(async (tx) => (await tx`select app.is_owner(${o.org}) as x`)[0].x)).toBe(false);
    await expect(as((tx) => tx`insert into background_jobs (org_id, kind, payload) values (${o.org}, 'scores.run', '{}')`)).rejects.toThrow(/row-level security/);
    expect(await as((tx) => tx`delete from memberships where org_id = ${o.org} returning user_id`)).toHaveLength(0);
    await expect(as((tx) => tx`select app.delete_organization(${o.org}, 'Org')`)).rejects.toThrow(/owner/);
    await expect(as((tx) => tx`select app.delete_account()`)).rejects.toThrow();
    const box = await withUser(o.owner, async (tx) => (await tx`insert into mailboxes (org_id, business_id, provider, address) values (${o.org}, ${o.a}, 'local', 'me@a.example') returning id`)[0].id as string);
    const r = await api(token, "POST", "/emails/drafts", { contact_id: contactA, subject: "Hello", body: "Text" });
    expect(r.body).toMatchObject({ status: "draft", to: "ana@one.example" });
    await expect(as((tx) => tx`update email_messages set status = 'queued' where id = ${r.body.id}`)).rejects.toThrow();
    expect((await admin`select status from email_messages where id = ${r.body.id}`)[0].status).toBe("draft");
    await admin`delete from mailboxes where id = ${box}`;
  });
  it("limits requests per key", async () => {
    const k = await key(o, ["contacts.read"]), [{ id }] = await admin`select id from api_keys where prefix = ${k.slice(0, 10)}`;
    expect((await api(k, "GET", "/me")).status).toBe(200);
    await admin`update rate_limits set hits = 1000 where key = ${`api:${id}`}`;
    const r = await api(k, "GET", "/me"); expect([r.status, r.headers.get("retry-after")]).toEqual([429, "60"]);
  });
});

describe("REST API", () => {
  let o: Org, k: string; beforeAll(async () => { o = await newOrg(); k = await key(o, ALL); });
  it("creates, changes only what was sent, and lists in pages", async () => {
    await withUser(o.owner, (tx) => tx`insert into custom_fields (org_id, entity, key, label, type) values (${o.org}, 'contact', 'size', 'Size', 'number')`);
    const made = await api(k, "POST", "/contacts", { first_name: "Cleo", last_name: "Ray", emails: ["cleo@x.example"], phones: ["+1 555 0100"], business_ids: [o.a], next_follow_up_at: "2027-01-05T09:00", custom: { size: 5, unknown: "dropped" } });
    expect(made.status).toBe(201); expect(made.body).toMatchObject({ first_name: "Cleo", emails: ["cleo@x.example"], custom: { size: 5 } }); expect(made.body.custom.unknown).toBeUndefined();
    const changed = await api(k, "PATCH", `/contacts/${made.body.id}`, { city: "Porto" });
    expect(changed.body).toMatchObject({ city: "Porto", last_name: "Ray", emails: ["cleo@x.example"], phones: ["+1 555 0100"], custom: { size: 5 }, next_follow_up_at: "2027-01-05T09:00:00.000Z" });
    expect(changed.body.businesses).toHaveLength(1);
    expect((await api(k, "POST", "/contacts", { first_name: "Dup", emails: ["cleo@x.example"] })).status).toBe(409);
    for (let i = 0; i < 30; i++) await withUser(o.owner, (tx) => createContact(tx, o.ctx, person({ first_name: `P${i}`, business_ids: [o.a] })));
    const p2 = await api(k, "GET", "/contacts?page=2&size=25&sort=name"); expect(p2.body).toMatchObject({ page: 2, size: 25, total: 31 }); expect(p2.body.data).toHaveLength(6);
    expect((await api(k, "GET", "/contacts?q=cleo")).body.total).toBe(1);
  });
  it("runs a deal through its stages with the same rules as the board", async () => {
    const d = await api(k, "POST", "/deals", { title: "Site", business_id: o.a, value: 1500.5, recurring: "10" });
    expect(d.body).toMatchObject({ value_minor: 150050, recurring_minor: 1000, currency: "USD", status: "open" });
    expect((await api(k, "PATCH", `/deals/${d.body.id}`, { title: "Site 2" })).body).toMatchObject({ title: "Site 2", value_minor: 150050, recurring_minor: 1000 });
    expect((await api(k, "PATCH", `/deals/${d.body.id}`, { stage_id: o.stage("Won") })).status).toBe(422);
    expect((await api(k, "POST", `/deals/${d.body.id}/stage`, { stage_id: o.stage("Lost") })).status).toBe(422);
    expect((await api(k, "POST", `/deals/${d.body.id}/stage`, { stage_id: o.stage("Won") })).body.status).toBe("won");
    const t = await api(k, "POST", "/tasks", { title: "Call", due_at: "2020-01-01T09:00" });
    expect((await api(k, "GET", "/tasks/overdue")).body.data.map((x: Json) => x.id)).toContain(t.body.id);
    expect((await api(k, "PATCH", `/tasks/${t.body.id}`, { completed: true })).body).toMatchObject({ title: "Call", priority: "medium", completed_at: expect.any(String) });
    expect((await admin`select via from audit_logs where org_id = ${o.org} and entity_type = 'tasks' limit 1`)[0].via).toBe("Test key");
  });
  it("answers bad requests clearly", async () => {
    expect((await api(k, "GET", "/nothing")).status).toBe(404);
    const m = await api(k, "PUT", "/contacts", {}); expect([m.status, m.headers.get("allow")]).toEqual([405, "GET, POST"]);
    expect((await api(k, "POST", "/contacts", "{bad")).status).toBe(400);
    expect((await api(k, "POST", "/contacts", "[]")).status).toBe(400);
    expect((await api(k, "POST", "/contacts", undefined)).status).toBe(415);
    expect((await api(k, "POST", "/contacts", { first_name: "x".repeat(210_000) })).status).toBe(413);
    const bad = await api(k, "POST", "/contacts", { first_name: "A", surprise: 1 }); expect(bad.status).toBe(422); expect(JSON.stringify(bad.body.error)).toContain("surprise");
    expect((await api(k, "GET", "/contacts/not-an-id")).status).toBe(422);
    expect((await api(k, "GET", "/contacts?size=7")).status).toBe(422);
    expect((await api(k, "GET", "/reports/constructor")).status).toBe(404);
  });
  it("answers every list and report address, and describes them all", async () => {
    const id = crypto.randomUUID();
    for (const e of ENDPOINTS.filter((x) => x.method === "GET")) { const path = e.path.replace("{key}", "win_rate").replace(/\{\w+\}/g, id), r = await api(k, "GET", path); expect([path, r.status]).toEqual([path, path.includes(id) ? 404 : 200]); }
    const spec = openapi("https://crm.example") as Json; expect(Object.values(spec.paths as Json).flatMap((p) => Object.keys(p as Json))).toHaveLength(ENDPOINTS.length);
    expect(spec.paths["/contacts/{id}"].patch.requestBody.content["application/json"].schema.required).toBeUndefined();
  });
});

describe("MCP server", () => {
  const connect = async (token: string) => { const c = new Client({ name: "test", version: "1" }); await c.connect(new StreamableHTTPClientTransport(new URL("http://localhost:3000/api/mcp"), { requestInit: { headers: { authorization: `Bearer ${token}` } }, fetch: (u, i) => { const r = new Request(u, i); return ({ POST: MCP_POST, GET: MCP_GET, DELETE: MCP_DELETE } as Record<string, typeof MCP_POST>)[r.method](r); } })); return c; };
  let o: Org; beforeAll(async () => { o = await newOrg(); });
  it("offers a reading key only reading tools", async () => {
    const c = await connect(await key(o, ["contacts.read", "deals.read"])), { tools } = await c.listTools(), names = tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["get_workspace", "search_contacts", "list_deals", "get_pipeline_summary"])); expect(names).not.toEqual(expect.arrayContaining(["create_contact"])); expect(names).not.toContain("get_revenue_summary");
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
    const r = await c.callTool({ name: "create_contact", arguments: { first_name: "X" } }).then((x) => x.isError, () => true); expect(r).toBe(true);
    expect((await admin`select count(*)::int as n from contacts where org_id = ${o.org}`)[0].n).toBe(0); await c.close();
  });
  it("has every tool the plan names, and they work", async () => {
    const c = await connect(await key(o, ALL)), names = (await c.listTools()).tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["search_contacts", "get_contact", "create_contact", "update_contact", "search_companies", "get_company", "list_deals", "create_deal", "update_deal_stage", "get_pipeline_summary", "create_task", "list_overdue_tasks", "get_upcoming_meetings", "get_revenue_summary", "generate_email_draft", "get_company_assessment", "generate_proposal_draft"]));
    expect(names.filter((n) => /send|delete|refund|approve|pay/.test(n))).toEqual([]);
    const made = await c.callTool({ name: "create_contact", arguments: { first_name: "Mia", emails: ["mia@x.example"], business_ids: [o.a] } }), id = (made.structuredContent as Json).id;
    expect((await c.callTool({ name: "update_contact", arguments: { id, city: "Rome" } })).structuredContent).toMatchObject({ first_name: "Mia", city: "Rome" });
    const p = await c.callTool({ name: "generate_proposal_draft", arguments: { business_id: o.a, company_id: ((await c.callTool({ name: "create_company", arguments: { name: "Acme", business_ids: [o.a] } })).structuredContent as Json).id } });
    expect(p.structuredContent).toMatchObject({ status: "draft" });
    const bad = await c.callTool({ name: "update_contact", arguments: { id: crypto.randomUUID(), city: "Rome" } }); expect(bad.isError).toBe(true); expect(JSON.stringify(bad.content)).toContain("No contact"); await c.close();
  });
  it("refuses strangers and other websites", async () => {
    const post = (h: Record<string, string>) => MCP_POST(new Request("http://localhost:3000/api/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...h }, body: "{}" }));
    expect((await post({})).status).toBe(401);
    expect((await post({ authorization: `Bearer ${await key(o, ["contacts.read"])}`, origin: "https://evil.example" })).status).toBe(403);
  });
});

describe("reports", () => {
  let o: Org; const std = (k: string): ReportSpec => reportSpec.parse({ kind: "standard", key: k, range: "30d" });
  const run = async (spec: ReportSpec, who = o.owner) => { const ctx = (await loadContext(who, o.org))!; return withUser(who, (tx) => runReport(tx, ctx, spec)); };
  beforeAll(async () => {
    o = await newOrg();
    await withUser(o.owner, async (tx) => {
      const make = async (x: Json, to?: string, reason: string | null = null) => { const d = await createDeal(tx, o.ctx, deal(o, x)); if (to) await move(tx, o.ctx, { id: d, stage_id: o.stage(to), lost_reason: reason, before_id: null }); return d; };
      await make({ title: "Open", value: "1000" }); await make({ title: "Euro", value: "500", currency: "EUR" }, "Proposal"); await make({ title: "Won 1", value: "300" }, "Won"); await make({ title: "Won 2", value: "100" }, "Won"); await make({ title: "Lost", value: "50" }, "Lost", "Price"); await make({ title: "Lost 2", value: "50", business_id: o.b }, "Lost", "Price");
    });
    // As the database owner: issuing invoices through the app always uses today's date.
    const [{ id: c }] = await admin`insert into companies (org_id, name) values (${o.org}, 'Acme') returning id`; await admin`insert into company_businesses (org_id, company_id, business_id) values (${o.org}, ${c}, ${o.a})`;
    for (const [amount, ago] of [[10000, 60], [4000, 10], [6000, 5]] as const) {
      const [{ id: i }] = await admin`insert into invoices (org_id, business_id, company_id, currency, status, number, subtotal_minor, issued_on, due_on) values (${o.org}, ${o.a}, ${c}, 'USD', 'sent', ${`T-${ago}`}, ${amount * 2}, current_date - ${ago}::int, current_date - ${ago - 1}::int) returning id`;
      await admin`insert into payments (org_id, business_id, invoice_id, kind, amount_minor, currency, method, received_at) values (${o.org}, ${o.a}, ${i}, 'payment', ${amount}, 'USD', 'bank_transfer', now() - make_interval(days => ${ago}))`;
    }
  });
  it("follows the formulas written on the page", async () => {
    expect((await run(std("win_rate"))).rows[0]).toMatchObject({ won: 2, lost: 2, rate: 0.5 });
    expect((await run(std("pipeline_value"))).rows.map((r) => [r.stage, r.currency, r.value, r.weighted])).toEqual([["New", "USD", 100000, 10000], ["Proposal", "EUR", 50000, 25000]]);
    expect((await run(std("deal_size"))).rows[0]).toMatchObject({ deals: 2, value: 40000, average: 20000, largest: 30000 });
    expect((await run(std("lost_reasons"))).rows[0]).toMatchObject({ reason: "Price", deals: 2, share: 1 });
    expect((await run(std("stage_conversion"))).rows.map((r) => [r.stage, r.reached])).toEqual([["New", 6], ["Proposal", 3], ["Won", 2]]);
    expect((await run(std("repeat_revenue"))).rows[0]).toMatchObject({ total: 10000, repeat: 10000, share: 1, clients: 1, repeaters: 1 });
    expect((await run(std("lifetime_value"))).rows[0]).toMatchObject({ client: "Acme", collected: 20000, payments: 3 });
    expect((await run(std("receivables"))).rows[0]).toMatchObject({ client: "Acme", d30: 10000, d60: 10000, total: 20000 });
    expect((await run(std("collected"))).rows[0]).toMatchObject({ business: "A", collected: 10000, outstanding: 20000 });
  });
  it("runs every ready-made report and every choice in the builder", async () => {
    for (const k of Object.keys(REPORTS)) { const r = await run(std(k)); expect(r.about.length).toBeGreaterThan(20); for (const row of r.rows) for (const c of r.columns) expect([k, c.key, c.key in row]).toEqual([k, c.key, true]); }
    for (const [source, d] of Object.entries(SOURCES)) for (const measure of Object.keys(d.measures)) for (const group of Object.keys(d.groups)) for (const [i, day] of Object.keys(d.dates).entries()) {
      const split = Object.keys(d.groups).filter((g) => g !== group)[i] ?? "", status = Object.keys(d.status)[i] ?? "";
      await run(reportSpec.parse({ kind: "custom", source, measure, group, date: day, split, status, range: "year" }));
    }
    const r = await run(reportSpec.parse({ kind: "custom", source: "deals", measure: "value", group: "status", date: "created", range: "30d" }));
    expect(r.rows.map((x) => [x.a, x.currency, x.value])).toEqual(expect.arrayContaining([["Open", "USD", 100000], ["Open", "EUR", 50000], ["Won", "USD", 40000]]));
    expect(reportSpec.safeParse({ kind: "custom", source: "deals", measure: "value; drop table deals", group: "status", date: "created" }).success).toBe(false);
    expect(reportSpec.safeParse({ kind: "custom", source: "deals", measure: "constructor", group: "status", date: "created" }).success).toBe(false);
  }, 60_000);
  it("respects permissions and businesses", async () => {
    const m = await addMember(o, "sales_rep", [o.b]);
    expect((await run(std("lost_reasons"), m.id)).rows[0].deals).toBe(1);
    await withUser(o.owner, (tx) => tx`insert into member_permissions (org_id, user_id, permission, allowed) values (${o.org}, ${m.id}, 'invoices.read', false)`);
    await expect(run(std("collected"), m.id)).rejects.toThrow(/permission/);
  });
  it("exports CSV that a spreadsheet cannot run, and a PDF", async () => {
    await withUser(o.owner, (tx) => createDeal(tx, o.ctx, deal(o, { title: "x", value: "5" })).then((d) => move(tx, o.ctx, { id: d, stage_id: o.stage("Lost"), lost_reason: "=HYPERLINK(1)", before_id: null })));
    const r = await run(std("lost_reasons")), csv = reportCsv(r); expect(csv).toContain("'=HYPERLINK(1)"); expect(reportCsv(await run(std("deal_size")))).toContain(",400,200,300");
    expect((await reportPdf(r, { name: "A", color: "#112233", website: null, booking_url: null })).subarray(0, 5).toString()).toBe("%PDF-");
  });
  it("runs scheduled reports once, stores them and moves the date", async () => {
    const [{ id }] = await withUser(o.owner, (tx) => tx`insert into saved_reports (org_id, name, spec, schedule, next_run_at) values (${o.org}, 'Weekly wins', ${tx.json(std("win_rate"))}, 'weekly', now() - interval '1 minute') returning id`);
    const w = createWorker(process.env.DATABASE_ADMIN_URL!, "report."); await w.schedule(); await w.schedule(); while (await w.runOne()); await w.close();
    const as = <T,>(fn: (tx: Tx) => Promise<T>) => withUser(o.owner, fn); await runScheduled(as, o.org, id);
    expect(await admin`select result->>'title' as t from report_runs where report_id = ${id}`).toEqual([expect.objectContaining({ t: "Win rate and sales cycle" })]);
    expect((await admin`select next_run_at > now() as later from saved_reports where id = ${id}`)[0].later).toBe(true);
    expect(await admin`select title from notifications where org_id = ${o.org} and title = 'Weekly wins is ready'`).toHaveLength(1);
    const stranger = await addMember(o, "admin", "all"); expect(await withUser(stranger.id, (tx) => tx`select id from saved_reports where id = ${id}`)).toHaveLength(0);
  });
  it("picks the next date in the person's time zone", () => {
    const now = new Date("2026-12-22T20:00:00Z"); // already Wednesday 23 December in Bangkok
    expect(nextRun("daily", "Asia/Bangkok", now).toISOString()).toBe("2026-12-24T00:00:00.000Z");
    expect(nextRun("weekly", "UTC", now).toISOString()).toBe("2026-12-28T07:00:00.000Z");
    expect(nextRun("monthly", "UTC", now).toISOString()).toBe("2027-01-01T07:00:00.000Z");
  });
});

describe("events, connections, history and deletion", () => {
  it("sends subscribed events once, signed, with ids only, and retries", async () => {
    const o = await newOrg(), as = <T,>(fn: (tx: Tx) => Promise<T>) => withUser(o.owner, fn);
    const t = await as(async (tx) => { const [x] = await tx`insert into webhook_targets (org_id, kind, name, url, business_id, events) values (${o.org}, 'webhook', 'Hook', 'https://hook.example/x', ${o.a}, ${["contact.created"]}) returning id`; await tx`select app.set_target_secret(${x.id}, ${seal("secret", x.id)})`; await createContact(tx, o.ctx, person({ first_name: "Eve", emails: ["eve@x.example"], business_ids: [o.a] })); await createContact(tx, o.ctx, person({ first_name: "Other", business_ids: [o.b] })); return x.id as string; });
    const list = await as((tx) => tx`select id, event, payload, status from webhook_deliveries where target_id = ${t}`); expect(list).toHaveLength(1); expect(JSON.stringify(list[0].payload)).not.toContain("eve@");
    const sent: Json[] = [], post = (status: number) => async (_u: string, body: string, headers: Record<string, string>) => { sent.push({ body: JSON.parse(body), headers }); return status; };
    await expect(sendEvent(as, list[0].id, false, post(500))).rejects.toThrow(); expect((await admin`select status from webhook_deliveries where id = ${list[0].id}`)[0].status).toBe("waiting");
    await sendEvent(as, list[0].id, false, post(200)); await sendEvent(as, list[0].id, false, post(200));
    expect(sent).toHaveLength(2); expect(sent[1].body).toMatchObject({ id: list[0].id, event: "contact.created" }); expect(sent[1].headers["idempotency-key"]).toBe(sent[0].headers["idempotency-key"]); expect(sent[1].headers["x-automojic-signature"]).toMatch(/^sha256=/);
    expect((await admin`select status from webhook_deliveries where id = ${list[0].id}`)[0].status).toBe("sent");
    await admin`update organizations set is_demo = true where id = ${o.org}`; await as((tx) => createContact(tx, o.ctx, person({ first_name: "Demo", business_ids: [o.a] }))); expect((await admin`select count(*)::int as n from webhook_deliveries where org_id = ${o.org}`)[0].n).toBe(1);
  });
  it("documents every report formula", () => {
    const doc = readFileSync("REPORTS.md", "utf8"); for (const r of Object.values(REPORTS)) expect(doc).toContain(`- **${r.title}:** ${r.about}`);
  });
  it("records what a connection test found", async () => {
    const o = await newOrg(), as = <T,>(fn: (tx: Tx) => Promise<T>) => withUser(o.owner, fn), none = async () => {};
    await as(async (tx) => { const [i] = await tx`insert into integrations (org_id, provider) values (${o.org}, 'dataforseo') returning id`; await tx`select app.set_integration_secret(${i.id}, ${seal("a:b", i.id)})`; });
    const tests = (dataforseo: (k: string) => Promise<unknown>) => ({ anthropic: none, stripe: none, dataforseo }), state = async () => (await admin`select verified_at is not null as ok, last_error from integrations where org_id = ${o.org}`)[0];
    await expect(testConnection(as, o.org, { provider: "dataforseo" }, tests(async () => { throw new Error("DataForSEO rejected the saved key."); }))).rejects.toThrow(/rejected/); expect(await state()).toMatchObject({ ok: false, last_error: "DataForSEO rejected the saved key." });
    await testConnection(as, o.org, { provider: "dataforseo" }, tests(async (k) => expect(k).toBe("a:b"))); expect(await state()).toMatchObject({ ok: true, last_error: null });
    await expect(testConnection(as, o.org, { provider: "stripe", account: crypto.randomUUID() }, tests(none))).rejects.toThrow(/not connected/);
  });
  it("drops old history only where an owner asked for it, and never business records", async () => {
    const [o, keep] = [await newOrg(), await newOrg()], m = await addMember(o, "admin", "all");
    await expect(withUser(m.id, (tx) => tx`select app.set_retention(${o.org}, 6)`)).rejects.toThrow(/owner/);
    await withUser(o.owner, async (tx) => { await tx`select app.set_retention(${o.org}, 6)`; await createContact(tx, o.ctx, person({ first_name: "Stay" })); });
    for (const x of [o, keep]) { await admin`insert into notifications (org_id, user_id, title, created_at) values (${x.org}, ${x.owner}, 'old', now() - interval '7 months'), (${x.org}, ${x.owner}, 'new', now())`; await admin`update contacts set created_at = now() - interval '5 years' where org_id = ${x.org}`; }
    await admin`select app.apply_retention()`;
    const left = async (x: Org) => (await admin`select title from notifications where org_id = ${x.org} and title in ('old','new') order by title`).map((r) => r.title); expect(await left(o)).toEqual(["new"]); expect(await left(keep)).toEqual(["new", "old"]);
    expect((await admin`select count(*)::int as n from contacts where org_id = ${o.org}`)[0].n).toBe(1);
  });
  it("deletes a workspace only for its owner and by name, and an account only when nobody is left without an owner", async () => {
    const o = await newOrg(), m = await addMember(o, "admin", "all"), lone = await newUser();
    await expect(withUser(m.id, (tx) => tx`select app.delete_organization(${o.org}, 'Org')`)).rejects.toThrow(/owner/);
    await expect(withUser(o.owner, (tx) => tx`select app.delete_organization(${o.org}, 'Wrong')`)).rejects.toThrow(/name/);
    await expect(withUser(o.owner, (tx) => tx`select app.delete_account()`)).rejects.toThrow(/only owner/);
    await withUser(m.id, (tx) => tx`select app.delete_account()`); await withUser(lone, (tx) => tx`select app.delete_account()`);
    expect(await admin`select id from auth.users where id in ${admin([m.id, lone])}`).toHaveLength(0);
    await withUser(o.owner, (tx) => tx`select app.delete_organization(${o.org}, 'Org')`); expect(await admin`select id from contacts where org_id = ${o.org}`).toHaveLength(0); expect(await admin`select id from organizations where id = ${o.org}`).toHaveLength(0);
  });
  it("lets an owner give or take single permissions", async () => {
    const o = await newOrg(), m = await addMember(o, "sales_rep", "all"), has = (p: string) => withUser(m.id, async (tx) => (await tx`select app.has_permission(${o.org}, ${p}) as x`)[0].x), set = (by: string, p: string, on: boolean) => withUser(by, (tx) => tx`insert into member_permissions (org_id, user_id, permission, allowed) values (${o.org}, ${m.id}, ${p}, ${on})`);
    expect([await has("audit.read"), await has("deals.read")]).toEqual([false, true]);
    await set(o.owner, "audit.read", true); await set(o.owner, "deals.read", false); expect([await has("audit.read"), await has("deals.read")]).toEqual([true, false]);
    await expect(set(m.id, "settings.manage", true)).rejects.toThrow(/row-level security/);
  });
});
