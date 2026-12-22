import "server-only";
import type { Tx } from "../db";
import { upsertTag } from "./contacts";
import { parseRow, type ParsedRow } from "@/lib/import-fields";

export type ImportRecord = {
  id: string; org_id: string; business_id: string; filename: string; source: string; status: string; headers: string[]; mapping: Record<string, string>;
  duplicate_mode: "skip" | "fill_empty" | "overwrite"; total: number; created_count: number; updated_count: number; skipped_count: number; failed_count: number;
  error: string | null; created_by: string; created_at: Date; finished_at: Date | null;
};
const COPY = ["first_name", "last_name", "job_title", "website", "linkedin_url", "country", "city", "lifecycle_stage"] as const;

/** Exact identity only: same external record, or same email. Names are never enough. */
async function match(tx: Tx, imp: ImportRecord, r: ParsedRow): Promise<string | null> {
  if (r.external_id && imp.source !== "csv") {
    const [m] = await tx`select contact_id from external_record_mappings where org_id = ${imp.org_id} and source = ${imp.source} and external_id = ${r.external_id}`;
    if (m) return m.contact_id;
  }
  if (!r.emails.length) return null;
  const [e] = await tx`select contact_id from contact_emails where org_id = ${imp.org_id} and email = any(${r.emails}::citext[]) order by array_position(${r.emails}::citext[], email) limit 1`;
  return e?.contact_id ?? null;
}

export async function previewImport(tx: Tx, imp: ImportRecord, mapping: Record<string, string>) {
  const rows = await tx`select row_no, data from import_rows where import_id = ${imp.id} order by row_no`;
  const seen = new Set<string>(), errors: { row: number; error: string }[] = [], emails: string[] = [];
  let valid = 0, inFile = 0, failed = 0;
  for (const { row_no, data } of rows) {
    try {
      const r = parseRow(data, mapping);
      valid++;
      if (r.emails.some((e) => seen.has(e))) inFile++;
      else if (r.emails[0]) emails.push(r.emails[0]);
      r.emails.forEach((e) => seen.add(e));
    } catch (e) {
      failed++;
      if (errors.length < 20) errors.push({ row: row_no, error: (e as Error).message });
    }
  }
  const [{ existing }] = await tx<{ existing: number }[]>`select count(*) as existing from contact_emails where org_id = ${imp.org_id} and email = any(${emails}::citext[])`;
  return { total: rows.length, valid, failed, existing, inFile, create: valid - existing - inFile, errors };
}

async function importRow(tx: Tx, imp: ImportRecord, r: ParsedRow, caches: { source: Map<string, string>; tag: Map<string, string>; company: Map<string, string> }) {
  const link = (contact: string) => tx`insert into contact_business_relationships (org_id, contact_id, business_id) values (${imp.org_id}, ${contact}, ${imp.business_id}) on conflict do nothing`;
  const existing = await match(tx, imp, r);
  if (existing && imp.duplicate_mode === "skip") return { outcome: "skipped", contact_id: existing, error: "Contact already exists", previous: null };

  let company_id: string | null = null, source_id: string | null = null;
  if (r.company) {
    const key = r.company.toLowerCase();
    company_id = caches.company.get(key) ?? (await tx`select id from companies where org_id = ${imp.org_id} and lower(name) = ${key} and archived_at is null order by created_at limit 1`)[0]?.id ?? null;
    if (!company_id) {
      company_id = crypto.randomUUID();
      await tx`insert into companies (id, org_id, name) values (${company_id}, ${imp.org_id}, ${r.company})`;
      await tx`insert into company_businesses values (${imp.org_id}, ${company_id}, ${imp.business_id})`;
    }
    caches.company.set(key, company_id);
  }
  if (r.source) {
    source_id = caches.source.get(r.source) ?? null;
    if (!source_id) {
      await tx`insert into lead_sources (org_id, name) values (${imp.org_id}, ${r.source}) on conflict do nothing`;
      source_id = (await tx`select id from lead_sources where org_id = ${imp.org_id} and name = ${r.source}`)[0].id as string;
      caches.source.set(r.source, source_id);
    }
  }

  let id: string, previous: Record<string, unknown> | null = null;
  if (existing) {
    id = existing;
    const [cur] = await tx`select * from contacts where id = ${id} for update`;
    if (cur.archived_at) return { outcome: "skipped", contact_id: id, error: "Matches an archived contact. Restore it to update it.", previous: null };
    // Never replace newer CRM data with an older export.
    const stale = r.updated_at !== null && r.updated_at < cur.updated_at;
    const incoming: Record<string, unknown> = { ...Object.fromEntries(COPY.map((k) => [k, r[k] || null])), company_id, source_id };
    const change: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(incoming)) {
      if (v === null || v === cur[k]) continue;
      const empty = cur[k] === null || cur[k] === "";
      if (empty || (imp.duplicate_mode === "overwrite" && !stale && !["company_id", "source_id"].includes(k))) change[k] = v;
    }
    if (Object.keys(change).length) {
      previous = Object.fromEntries(Object.keys(change).map((k) => [k, [cur[k], change[k]]]));
      await tx`update contacts set ${tx(change as never)} where id = ${id}`;
    }
    await link(id);
  } else {
    id = crypto.randomUUID();
    const base = Object.fromEntries(COPY.map((k) => [k, r[k]]));
    await tx`insert into contacts ${tx({ ...base, id, org_id: imp.org_id, emails_text: r.emails.join(" "), lifecycle_stage: r.lifecycle_stage ?? "lead", company_id, source_id } as never)}`;
    await link(id);
  }
  // On create a conflict means the address belongs to a record this user cannot see: fail the row rather than drop the email.
  for (const [i, email] of r.emails.entries())
    await tx`insert into contact_emails (org_id, contact_id, email, is_primary) values (${imp.org_id}, ${id}, ${email}, ${!existing && i === 0}) ${existing ? tx`on conflict (org_id, email) do nothing` : tx``}`;
  if (r.phone) await tx`insert into contact_phones (org_id, contact_id, phone) select ${imp.org_id}, ${id}, ${r.phone}
    where not exists (select 1 from contact_phones where contact_id = ${id} and digits = regexp_replace(${r.phone}, '\\D', '', 'g'))`;
  for (const t of r.tags) {
    const tag = caches.tag.get(t) ?? (await upsertTag(tx, imp.org_id, t));
    caches.tag.set(t, tag);
    await tx`insert into entity_tags (org_id, tag_id, contact_id) values (${imp.org_id}, ${tag}, ${id}) on conflict do nothing`;
  }
  if (r.note && !existing) await tx`insert into notes (org_id, business_id, contact_id, body) values (${imp.org_id}, ${imp.business_id}, ${id}, ${r.note})`;
  if (r.external_id && imp.source !== "csv") await tx`insert into external_record_mappings (org_id, source, external_id, contact_id) values (${imp.org_id}, ${imp.source}, ${r.external_id}, ${id}) on conflict do nothing`;
  return { outcome: existing ? "updated" : "created", contact_id: id, error: null, previous };
}

/** Imports the next batch of rows. Safe to re-run after a crash: finished rows are recorded in the same transaction. */
export async function runImportBatch(tx: Tx, importId: string, size = 200): Promise<"more" | "done"> {
  const [imp] = await tx<ImportRecord[]>`select * from imports where id = ${importId} for update`;
  if (!imp || !["queued", "running"].includes(imp.status)) return "done";
  if (imp.status === "queued") await tx`update imports set status = 'running' where id = ${importId}`;
  const rows = await tx`select row_no, data from import_rows where import_id = ${importId} and outcome is null order by row_no limit ${size}`;
  const caches = { source: new Map<string, string>(), tag: new Map<string, string>(), company: new Map<string, string>() };
  const tally: Record<string, number> = { created: 0, updated: 0, skipped: 0, failed: 0 };
  for (const { row_no, data } of rows) {
    let res: { outcome: string; contact_id: string | null; error: string | null; previous: Record<string, unknown> | null };
    try {
      const parsed = parseRow(data, imp.mapping);
      // A savepoint keeps one bad row from undoing the batch. Caches may hold ids from a rolled back savepoint, so use a copy.
      const local = { source: new Map(caches.source), tag: new Map(caches.tag), company: new Map(caches.company) };
      res = await (tx.savepoint((sp) => importRow(sp as unknown as Tx, imp, parsed, local)) as ReturnType<typeof importRow>);
      Object.assign(caches, local);
    } catch (e) {
      const db = e as { code?: string; message: string };
      res = { outcome: "failed", contact_id: null, error: db.code === "23505" ? "Email belongs to a contact you do not have access to" : db.code ? "The database rejected this row" : db.message, previous: null };
    }
    tally[res.outcome]++;
    await tx`update import_rows set outcome = ${res.outcome}, contact_id = ${res.contact_id}, error = ${res.error}, previous = ${res.previous ? tx.json(res.previous as never) : null}, imported_at = clock_timestamp()
      where import_id = ${importId} and row_no = ${row_no}`;
  }
  const done = rows.length < size;
  await tx`update imports set created_count = created_count + ${tally.created}, updated_count = updated_count + ${tally.updated}, skipped_count = skipped_count + ${tally.skipped},
    failed_count = failed_count + ${tally.failed}, status = ${done ? "completed" : "running"}, finished_at = ${done ? new Date() : null} where id = ${importId}`;
  return done ? "done" : "more";
}

/** Archives contacts this import created and restores values it replaced, but only where nobody has edited them since. */
export async function rollbackImport(tx: Tx, importId: string): Promise<void> {
  const [imp] = await tx`select status, finished_at from imports where id = ${importId} for update`;
  if (imp?.status !== "rolling_back") return;
  // A contact with deals, or edited after import, is kept.
  await tx`with gone as (
      update contacts c set archived_at = now() from import_rows r
      where r.import_id = ${importId} and r.outcome = 'created' and c.id = r.contact_id and c.archived_at is null and c.updated_at <= ${imp.finished_at}
        and not exists (select 1 from deals d where d.primary_contact_id = c.id) returning c.id)
    update import_rows r set outcome = 'rolled_back' from gone where r.import_id = ${importId} and r.contact_id = gone.id and r.outcome = 'created'`;
  // Release their emails so the same file can be imported again.
  await tx`delete from contact_emails e using import_rows r where r.import_id = ${importId} and r.outcome = 'rolled_back' and e.contact_id = r.contact_id`;
  const updated = await tx`select row_no, contact_id, previous from import_rows where import_id = ${importId} and outcome = 'updated' and previous is not null order by row_no desc`;
  for (const u of updated) {
    const [cur] = await tx`select * from contacts where id = ${u.contact_id} for update`;
    if (!cur) continue;
    const back = Object.fromEntries(Object.entries(u.previous as Record<string, [unknown, unknown]>).filter(([k, [, now]]) => cur[k] === now).map(([k, [was]]) => [k, was]));
    if (Object.keys(back).length) await tx`update contacts set ${tx(back as never)} where id = ${u.contact_id}`;
    await tx`update import_rows set outcome = 'rolled_back' where import_id = ${importId} and row_no = ${u.row_no}`;
  }
  await tx`update imports set status = 'rolled_back', finished_at = now() where id = ${importId}`;
}
