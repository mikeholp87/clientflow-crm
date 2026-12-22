// Measures the real list, search and dashboard code against 100,000 generated contacts in a throwaway database (crm_test_perf).
import postgres from "postgres";
import { sql, withUser, type Tx } from "@/server/db";
import { listContacts, type Scope } from "@/server/crm/contacts";
import { loadDashboard, resolveRange } from "@/server/crm/dashboard";
import { REPORTS, runReport, type ReportCtx } from "@/server/reports";
import { globalSearch, listDeals } from "@/server/crm/records";

const N = Number(process.argv[2] ?? 100_000), LIMIT_MS = 1000, RUNS = 7;
const admin = postgres(process.env.DATABASE_ADMIN_URL!, { max: 1, onnotice: () => {} });
async function user(all: boolean, org?: string, biz?: string) {
  const id = crypto.randomUUID();
  await admin`insert into auth.users (id, email) values (${id}, ${`${id}@test.example`})`;
  await admin`insert into profiles (id, email) values (${id}, ${`${id}@test.example`}) on conflict do nothing`;
  if (org) { await admin`insert into memberships (org_id, user_id, role, all_businesses) values (${org}, ${id}, 'sales_rep', ${all})`; await admin`insert into business_memberships values (${org}, ${biz!}, ${id})`; }
  return id;
}
async function main() {
  if (!/\/crm_test_perf$/.test(process.env.DATABASE_ADMIN_URL ?? "")) throw new Error("perf runs only against crm_test_perf");
  const owner = await user(true);
  const org = await withUser(owner, async (tx) => (await tx`select app.create_organization('Perf') as o`)[0].o as string);
  await admin`insert into businesses (org_id, name, slug) select ${org}, 'B' || g, 'b' || g from generate_series(1, 7) g`;
  const [{ id: pipe }] = await admin`insert into pipelines (org_id, name) values (${org}, 'P') returning id`;
  await admin`insert into pipeline_stages (org_id, pipeline_id, name, kind, probability, position) values (${org}, ${pipe}, 'New', 'open', 10, 0), (${org}, ${pipe}, 'Won', 'won', 100, 1)`;
  let t = Date.now();
  await admin.begin(async (tx) => {
    await tx`set local session_replication_role = replica`; // skip per-row triggers while generating
    await tx`insert into contacts (id, org_id, first_name, last_name, primary_email, emails_text, lifecycle_stage, created_at)
      select gen_random_uuid(), ${org}, (array['Avery','Blake','Carmen','Devon','Elena','Farid','Greta','Hugo'])[1 + g % 8], 'Person' || md5(g::text), 'p' || g || '@load.example', 'p' || g || '@load.example', (array['lead','mql','customer','subscriber'])[1 + g % 4], now() - make_interval(mins => g * 5) from generate_series(1, ${N}) g`;
    await tx`insert into contact_emails (org_id, contact_id, email, is_primary) select org_id, id, primary_email, true from contacts where org_id = ${org}`;
    await tx`insert into contact_business_relationships (org_id, contact_id, business_id) select ${org}, c.id, b.id from (select id, row_number() over () as n from contacts where org_id = ${org}) c join (select id, row_number() over (order by name) as n from businesses where org_id = ${org}) b on b.n = 1 + c.n % 7`;
    await tx`insert into deals (org_id, business_id, pipeline_id, stage_id, title, value_minor, currency, status, primary_contact_id, created_at, closed_at)
      select ${org}, r.business_id, ${pipe}, s.id, 'Deal ' || r.n, 1000 * (r.n % 50), 'USD', s.kind, r.contact_id, now() - make_interval(hours => r.n::int), case when s.kind = 'won' then now() - make_interval(hours => (r.n / 2)::int) end
      from (select *, row_number() over () as n from contact_business_relationships where org_id = ${org} limit 10000) r join pipeline_stages s on s.pipeline_id = ${pipe} and s.position = r.n % 2`;
  });
  await admin`vacuum analyze`;
  console.log(`generated ${N} contacts and 10000 deals in ${Date.now() - t} ms`);
  const businesses = [...(await admin`select * from businesses where org_id = ${org} order by name`)] as unknown as Scope["businesses"];
  const rep = await user(false, org, businesses[0].id);
  const all: Scope = { orgId: org, userId: owner, timezone: "UTC", businessId: null, businesses }, one: Scope = { ...all, userId: rep, businesses: [businesses[0]] };
  const range = resolveRange({ range: "30d" }, "UTC");
  const cases: [string, Scope, (tx: Tx, c: Scope) => Promise<unknown>][] = [];
  for (const [who, c] of [["owner", all], ["restricted", one]] as const) cases.push(
    [`${who}: first page`, c, (tx, x) => listContacts(tx, x, {})], [`${who}: page 200`, c, (tx, x) => listContacts(tx, x, { page: "200" })],
    [`${who}: sort by email`, c, (tx, x) => listContacts(tx, x, { sort: "email", dir: "asc" })], [`${who}: filter by stage`, c, (tx, x) => listContacts(tx, x, { stage: "customer" })],
    [`${who}: rare search`, c, (tx, x) => listContacts(tx, x, { q: "p77777@" })], [`${who}: broad search`, c, (tx, x) => listContacts(tx, x, { q: "carmen" })],
    [`${who}: global search`, c, (tx, x) => globalSearch(tx, x, "carmen")], [`${who}: deals`, c, (tx, x) => listDeals(tx, x, {})], [`${who}: dashboard`, c, (tx, x) => loadDashboard(tx, x, range, pipe)]);
  // Everyone may see the report data here, so that the cost of the business limits is measured and not skipped.
  const permissions = [...new Set(Object.values(REPORTS).flatMap((r) => r.needs))]; await admin`update memberships set role = 'admin' where user_id = ${rep}`;
  for (const [who, c] of [["owner", all], ["restricted", one]] as const) for (const key of Object.keys(REPORTS)) cases.push([`${who}: report ${key}`, c, (tx, x) => runReport(tx, { ...x, permissions } as ReportCtx, { kind: "standard", key, range: "year", from: "", to: "" })]);
  let slow = 0;
  for (const [name, c, fn] of cases) {
    const ms: number[] = [];
    for (let i = 0; i < (name.includes("report") ? 3 : RUNS); i++) { t = performance.now(); await withUser(c.userId, (tx) => fn(tx, c)); ms.push(performance.now() - t); }
    ms.sort((a, b) => a - b); const worst = ms.at(-1)!; if (worst > LIMIT_MS) slow++;
    console.log(`${worst > LIMIT_MS ? "SLOW" : "ok  "} ${name.padEnd(42)} median ${ms[ms.length >> 1].toFixed(0)} ms, worst ${worst.toFixed(0)} ms`);
  }
  await Promise.all([admin.end(), sql.end()]);
  if (slow) { console.error(`${slow} queries over ${LIMIT_MS} ms`); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
