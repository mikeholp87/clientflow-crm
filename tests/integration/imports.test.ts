import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withUser } from "@/server/db";
import { createContact } from "@/server/crm/contacts";
import { previewImport, type ImportRecord } from "@/server/crm/imports";
import { createWorker } from "@/server/jobs";
import { admin, newOrg, person, type Org } from "./helpers";

let o: Org;
const worker = createWorker(process.env.DATABASE_ADMIN_URL!, "import") /* other files queue jobs in the same database */;
beforeAll(async () => { o = await newOrg(); });
afterAll(() => worker.close());
const mapping = { Email: "email", First: "first_name", City: "city", Title: "job_title", Co: "company", Updated: "updated_at", Tags: "tags" };
async function load(rows: Record<string, string>[], mode = "fill_empty") {
  return withUser(o.owner, async (tx) => {
    const [{ id }] = await tx`insert into imports (org_id, business_id, filename, headers, mapping, duplicate_mode, status, total) values (${o.org}, ${o.a}, 'f.csv', ${Object.keys(mapping)}, ${tx.json(mapping)}, ${mode}, 'queued', ${rows.length}) returning id`;
    await tx`insert into import_rows ${tx(rows.map((data, i) => ({ import_id: id, org_id: o.org, row_no: i + 1, data: tx.json(data) as never })))}`;
    return id as string;
  });
}
const queue = (kind: string, id: string) => withUser(o.owner, (tx) => tx`insert into background_jobs (org_id, kind, payload) values (${o.org}, ${kind}, ${tx.json({ import_id: id })})`);
const drain = async () => { while (await worker.runOne()); };
const get = async (email: string) => (await admin`select c.* from contacts c join contact_emails e on e.contact_id = c.id where e.org_id = ${o.org} and e.email = ${email}`)[0];
const status = async (id: string) => (await admin<ImportRecord[]>`select * from imports where id = ${id}`)[0];

describe("import", () => {
  it("imports good rows, reports bad ones, fills blanks only, and rolls back untouched records", async () => {
    await withUser(o.owner, (tx) => createContact(tx, o.ctx, person({ first_name: "Existing", city: "Austin", emails: ["old@i.example"] })));
    const id = await load([{ Email: "new@i.example", First: "New", Co: "Acme", Tags: "x;y" }, { Email: "old@i.example", First: "Changed", City: "Paris", Title: "CTO" }, { Email: "NEW@i.example", City: "Rome" }, { Email: "broken", First: "Bad" }, { Email: "kept@i.example", First: "Kept" }]);
    const p = await withUser(o.owner, async (tx) => previewImport(tx, (await status(id)), mapping));
    expect(p).toMatchObject({ total: 5, failed: 1, existing: 1, inFile: 1, create: 2 });
    await queue("import.run", id); await drain();
    expect(await status(id)).toMatchObject({ status: "completed", created_count: 2, updated_count: 2, failed_count: 1 });
    expect(await get("old@i.example")).toMatchObject({ first_name: "Existing", city: "Austin", job_title: "CTO" }); expect(await get("new@i.example")).toMatchObject({ first_name: "New", city: "Rome" });
    expect((await admin`select error from import_rows where import_id = ${id} and outcome = 'failed'`)[0].error).toContain("Invalid email");
    expect((await admin`select title from notifications where user_id = ${o.owner}`)[0].title).toContain("Import completed");
    await withUser(o.owner, (tx) => tx`update contacts set city = 'Edited' where primary_email = 'kept@i.example'`);
    await withUser(o.owner, (tx) => tx`update imports set status = 'rolling_back' where id = ${id}`); await queue("import.rollback", id); await drain();
    expect(await status(id)).toMatchObject({ status: "rolled_back" }); expect(await get("new@i.example")).toBeUndefined();
    expect((await get("old@i.example")).job_title).toBeNull(); expect((await get("kept@i.example")).archived_at).toBeNull();
  });
  it("does not let an older file overwrite newer data", async () => {
    await withUser(o.owner, (tx) => createContact(tx, o.ctx, person({ first_name: "Now", emails: ["s@i.example"] })));
    await queue("import.run", await load([{ Email: "s@i.example", First: "Older", Updated: "2020-01-01" }], "overwrite")); await drain(); expect((await get("s@i.example")).first_name).toBe("Now");
    await queue("import.run", await load([{ Email: "s@i.example", First: "Newer" }], "overwrite")); await drain(); expect((await get("s@i.example")).first_name).toBe("Newer");
  });
});
describe("job queue", () => {
  it("retries, then gives up, and never runs a job twice at once", async () => {
    await withUser(o.owner, (tx) => tx`insert into background_jobs (org_id, kind, max_attempts, dedupe_key) values (${o.org}, 'import-unknown', 2, 'k1')`);
    await expect(withUser(o.owner, (tx) => tx`insert into background_jobs (org_id, kind, dedupe_key) values (${o.org}, 'import-unknown', 'k1')`)).rejects.toMatchObject({ code: "23505" });
    const ran = await Promise.all([worker.runOne(), worker.runOne()]); expect(ran.filter(Boolean).length).toBe(1);
    expect((await admin`select status, attempts from background_jobs where dedupe_key = 'k1'`)[0]).toEqual({ status: "queued", attempts: 1 });
    await admin`update background_jobs set run_at = now() where dedupe_key = 'k1'`; await drain();
    expect((await admin`select status from background_jobs where dedupe_key = 'k1'`)[0].status).toBe("failed");
  });
  it("refuses to queue work as someone else", async () => { const other = await newOrg(); await expect(withUser(o.owner, (tx) => tx`insert into background_jobs (org_id, kind, run_as) values (${o.org}, 'x', ${other.owner})`)).rejects.toMatchObject({ code: "42501" }); });
});
