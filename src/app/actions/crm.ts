"use server";
import { z } from "zod";
import { action, UserError } from "@/server/action";
import * as C from "@/server/crm/contacts";
import * as R from "@/server/crm/records";
import * as S from "@/lib/schemas";
import { fromLocal } from "@/lib/format";

const withId = <T extends z.ZodType>(input: T) => z.object({ id: S.id, input });

export const createContact = action(S.contactInput, "contacts.write", async (tx, i, ctx) =>
  C.createContact(tx, ctx, { ...i, custom: await R.checkCustom(tx, ctx.orgId, "contact", i.custom) }));
export const updateContact = action(withId(S.contactInput), "contacts.write", async (tx, { id, input }, ctx) =>
  C.updateContact(tx, ctx, id, { ...input, custom: await R.checkCustom(tx, ctx.orgId, "contact", input.custom) }));
export const bulkContacts = action(S.bulkInput, "contacts.write", async (tx, i, ctx) => {
  if (["archive", "restore"].includes(i.change.kind) && !ctx.permissions.includes("contacts.delete")) throw new UserError("You do not have permission to archive contacts.");
  return C.bulkContacts(tx, ctx, i);
});
export const mergeContacts = action(
  z.object({ survivor: S.id, duplicate: S.id, chosen: z.record(z.string(), z.enum(["survivor", "duplicate"])) }), "contacts.delete",
  async (tx, i) => { await tx`select app.merge_contacts(${i.survivor}, ${i.duplicate}, ${tx.json(i.chosen)})`; });
export const saveRelationship = action(S.relationshipInput, "contacts.write", async (tx, i, ctx) => {
  await tx`insert into contact_business_relationships ${tx({ org_id: ctx.orgId, ...i, consent_at: i.email_consent === "unknown" ? null : new Date() })}
    on conflict (contact_id, business_id) do update set relationship = excluded.relationship, consent_source = excluded.consent_source, email_consent = excluded.email_consent,
      consent_at = case when contact_business_relationships.email_consent = excluded.email_consent then contact_business_relationships.consent_at else excluded.consent_at end`;
});
export const removeRelationship = action(z.object({ contact_id: S.id, business_id: S.id }), "contacts.write", async (tx, i) => {
  await tx`delete from contact_business_relationships where contact_id = ${i.contact_id} and business_id = ${i.business_id}`;
});

export const createCompany = action(S.companyInput, "contacts.write", async (tx, i, ctx) =>
  R.createCompany(tx, ctx, { ...i, custom: await R.checkCustom(tx, ctx.orgId, "company", i.custom) }));
export const updateCompany = action(withId(S.companyInput), "contacts.write", async (tx, { id, input }, ctx) =>
  R.updateCompany(tx, ctx, id, { ...input, custom: await R.checkCustom(tx, ctx.orgId, "company", input.custom) }));

export const createDeal = action(S.dealInput, "deals.write", async (tx, i, ctx) =>
  R.createDeal(tx, ctx, { ...i, custom: await R.checkCustom(tx, ctx.orgId, "deal", i.custom) }));
export const updateDeal = action(withId(S.dealInput), "deals.write", async (tx, { id, input }, ctx) =>
  R.updateDeal(tx, ctx, id, { ...input, custom: await R.checkCustom(tx, ctx.orgId, "deal", input.custom) }));
export const moveDeal = action(S.moveDeal, "deals.write", (tx, i, ctx) => R.move(tx, ctx, i));
export const setProjectStatus = action(z.object({ id: S.id, status: z.enum(["not_started", "in_progress", "testing", "delivered"]) }), "deals.write", async (tx, i, ctx) => {
  await tx`update deals set project_status = ${i.status} where id = ${i.id} and org_id = ${ctx.orgId} and status = 'won'`;
});
/** Archive or restore a company or deal. */
export const setArchived = action(z.object({ entity: z.enum(["company", "deal"]), id: S.id, archived: z.boolean() }), null, async (tx, i, ctx) => {
  const need = i.entity === "deal" ? "deals.write" : "contacts.delete";
  if (!ctx.permissions.includes(need)) throw new UserError("You do not have permission to do that.");
  const table = i.entity === "deal" ? "deals" : "companies";
  await tx`update ${tx(table)} set archived_at = ${i.archived ? new Date() : null} where id = ${i.id} and org_id = ${ctx.orgId}`;
});

export const createTask = action(S.taskInput, "tasks.write", (tx, i, ctx) => R.createTask(tx, ctx, i));
export const updateTask = action(withId(S.taskInput), "tasks.write", async (tx, { id, input }, ctx) => {
  await tx`update tasks set ${tx({ ...input, due_at: input.due_at ? fromLocal(input.due_at, ctx.timezone) : null })} where id = ${id} and org_id = ${ctx.orgId}`;
});
export const completeTask = action(z.object({ id: S.id, done: z.boolean() }), "tasks.write", async (tx, i, ctx) => {
  await tx`update tasks set completed_at = ${i.done ? new Date() : null} where id = ${i.id} and org_id = ${ctx.orgId}`;
});
export const snoozeTask = action(z.object({ id: S.id, days: z.number().int().min(1).max(90) }), "tasks.write", async (tx, i, ctx) => {
  await tx`update tasks set snoozed_until = now() + make_interval(days => ${i.days}) where id = ${i.id} and org_id = ${ctx.orgId}`;
});
export const deleteTask = action(z.object({ id: S.id }), "tasks.write", async (tx, i, ctx) => { await tx`delete from tasks where id = ${i.id} and org_id = ${ctx.orgId}`; });

export const addNote = action(S.noteInput, "tasks.write", (tx, i, ctx) => R.addNote(tx, ctx, i));
export const pinNote = action(z.object({ id: S.id, pinned: z.boolean() }), "tasks.write", async (tx, i, ctx) => { await tx`update notes set pinned = ${i.pinned} where id = ${i.id} and org_id = ${ctx.orgId}`; });
export const deleteNote = action(z.object({ id: S.id }), "tasks.write", async (tx, i, ctx) => { await tx`delete from notes where id = ${i.id} and org_id = ${ctx.orgId}`; });
export const logActivity = action(S.activityInput, "tasks.write", (tx, i, ctx) => R.logActivity(tx, ctx, i));
export const setTag = action(z.object({ entity: z.enum(["contact", "company", "deal"]), id: S.id, name: z.string().trim().min(1).max(50), on: z.boolean() }), null, async (tx, i, ctx) => {
  if (!ctx.permissions.includes(i.entity === "deal" ? "deals.write" : "contacts.write")) throw new UserError("You do not have permission to do that.");
  const col = tx(`${i.entity}_id`);
  if (i.on) await tx`insert into entity_tags (org_id, tag_id, ${col}) values (${ctx.orgId}, ${await C.upsertTag(tx, ctx.orgId, i.name)}, ${i.id}) on conflict do nothing`;
  else await tx`delete from entity_tags where ${col} = ${i.id} and tag_id in (select id from tags where org_id = ${ctx.orgId} and name = ${i.name})`;
});

const PREFS = z.enum(["dashboard", "contact_columns", "sidebar"]);
export const savePreference = action(z.object({ key: PREFS, value: z.json().refine((v) => JSON.stringify(v).length < 5000, "Too large") }), null, async (tx, i, ctx) => {
  await tx`insert into user_preferences (org_id, user_id, key, value) values (${ctx.orgId}, ${ctx.userId}, ${i.key}, ${tx.json(i.value as never)})
    on conflict (org_id, user_id, key) do update set value = excluded.value`;
});
export const saveView = action(z.object({ entity: z.enum(["contacts", "companies", "deals", "tasks"]), name: z.string().trim().min(1, "Name the view").max(80), query: z.string().max(2000) }), null, async (tx, i, ctx) => {
  await tx`insert into saved_views ${tx({ org_id: ctx.orgId, ...i })}`;
});
export const deleteView = action(z.object({ id: S.id }), null, async (tx, i) => { await tx`delete from saved_views where id = ${i.id}`; });
export const markNotificationsRead = action(z.object({}), null, async (tx, _i, ctx) => {
  await tx`update notifications set read_at = now() where org_id = ${ctx.orgId} and read_at is null`;
});

// ---------------------------------------------------------------- imports: rows arrive in chunks so large files never block the browser or hit body limits
export const startImport = action(z.object({ filename: z.string().max(200), source: z.enum(["csv", "hubspot", "highlevel", "google"]), headers: z.array(z.string().max(200)).min(1).max(200), business_id: S.id }), "contacts.import",
  async (tx, i, ctx) => (await tx`insert into imports ${tx({ org_id: ctx.orgId, ...i })} returning id`)[0].id as string);
export const addImportRows = action(z.object({ id: S.id, start: z.number().int().min(1).max(500_000), rows: z.array(z.record(z.string(), z.string().max(20_000))).min(1).max(500) }), "contacts.import", async (tx, i, ctx) => {
  const [imp] = await tx`select 1 from imports where id = ${i.id} and status = 'uploading'`;
  if (!imp) throw new UserError("This import is no longer accepting rows.");
  await tx`insert into import_rows (import_id, org_id, row_no, data) select ${i.id}, ${ctx.orgId}, ${i.start}::int + (n - 1)::int, d from jsonb_array_elements(${tx.json(i.rows)}) with ordinality x(d, n) on conflict do nothing`;
});
export const previewImport = action(z.object({ id: S.id, mapping: z.record(z.string(), z.string()) }), "contacts.import", async (tx, i) => {
  const { previewImport } = await import("@/server/crm/imports");
  const [imp] = await tx`select * from imports where id = ${i.id}`;
  if (!imp) throw new UserError("Import not found.");
  return previewImport(tx, imp as never, i.mapping);
});
export const confirmImport = action(z.object({ id: S.id, mapping: z.record(z.string(), z.string()), duplicate_mode: z.enum(["skip", "fill_empty", "overwrite"]) }), "contacts.import", async (tx, i, ctx) => {
  const { IMPORT_LABELS } = await import("@/lib/import-fields");
  if (Object.values(i.mapping).some((f) => !(f in IMPORT_LABELS))) throw new UserError("Unknown import field.");
  const r = await tx`update imports set mapping = ${tx.json(i.mapping)}, duplicate_mode = ${i.duplicate_mode}, status = 'queued', total = (select count(*) from import_rows where import_id = ${i.id})
    where id = ${i.id} and status = 'uploading' returning id`;
  if (!r.length) throw new UserError("This import has already started.");
  await tx`insert into background_jobs (org_id, kind, payload, dedupe_key) values (${ctx.orgId}, 'import.run', ${tx.json({ import_id: i.id })}, ${`import:${i.id}`})`;
});
export const rollbackImport = action(z.object({ id: S.id }), "contacts.import", async (tx, i, ctx) => {
  const r = await tx`update imports set status = 'rolling_back' where id = ${i.id} and status = 'completed' returning id`;
  if (!r.length) throw new UserError("Only a completed import can be rolled back.");
  await tx`insert into background_jobs (org_id, kind, payload, dedupe_key) values (${ctx.orgId}, 'import.rollback', ${tx.json({ import_id: i.id })}, ${`rollback:${i.id}`})`;
});
