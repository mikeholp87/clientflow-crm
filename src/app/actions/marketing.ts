"use server";
import { z } from "zod";
import { action, UserError } from "@/server/action";
import { CHANNELS, FORM_TEMPLATES, formFields } from "@/lib/forms";
import { toMinor } from "@/lib/format";
import { enrollSegment } from "@/server/marketing";

const id = z.uuid(), blank = (v: unknown) => (v === "" ? null : v), optId = z.preprocess(blank, id.nullish()), text = (n: number) => z.string().trim().max(n), name = text(120).min(1, "Enter a name");
const url = text(2000).regex(/^https?:\/\/[^\s]+\.[^\s]+/i, "Enter a full address starting with https://"), optUrl = z.preprocess(blank, url.nullish()), day = z.preprocess(blank, z.iso.date().nullish());
const saved = (rows: { length: number }) => { if (!rows.length) throw new UserError("That record was not found, or you cannot change it."); };

export const createForm = action(z.object({ name, business_id: id, template: z.enum(Object.keys(FORM_TEMPLATES) as [string, ...string[]]) }), "marketing.write", async (tx, i, ctx) => {
  const t = FORM_TEMPLATES[i.template], [src] = await tx`select id from lead_sources where org_id = ${ctx.orgId} and name = 'Website form'`;
  return (await tx`insert into forms (org_id, business_id, name, template, title, button, thanks, fields, source_id, notify_id) values (${ctx.orgId}, ${i.business_id}, ${i.name}, ${i.template}, ${t.title}, ${t.button}, ${t.thanks}, ${tx.json(t.fields)}, ${src?.id ?? null}, ${ctx.userId}) returning id`)[0].id as string;
});
export const saveForm = action(z.object({ id, name, title: text(200), intro: text(2000), button: text(40).min(1, "Name the button"), thanks: text(1000).min(1, "Write a thank-you message"), fields: formFields, source_id: optId, notify_id: optId }), "marketing.write", async (tx, { id: f, fields, ...i }, ctx) =>
  saved(await tx`update forms set ${tx({ ...i, source_id: i.source_id ?? null, notify_id: i.notify_id ?? null })}, fields = ${tx.json(fields)} where id = ${f} and org_id = ${ctx.orgId} returning 1`));
export const setFormStatus = action(z.object({ id, status: z.enum(["active", "paused"]) }), "marketing.write", async (tx, i, ctx) => saved(await tx`update forms set status = ${i.status} where id = ${i.id} and org_id = ${ctx.orgId} returning 1`));
export const deleteForm = action(z.object({ id }), "marketing.write", async (tx, i, ctx) => saved(await tx`delete from forms where id = ${i.id} and org_id = ${ctx.orgId} returning 1`));
export const deleteSubmission = action(z.object({ id }), "marketing.write", async (tx, i, ctx) => saved(await tx`delete from form_submissions where id = ${i.id} and org_id = ${ctx.orgId} returning 1`));

export const savePage = action(z.object({ id: optId, name, business_id: id, form_id: optId, slug: text(80).toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Use letters, numbers and single hyphens").min(3, "Use at least 3 characters"), headline: text(200).min(1, "Write a headline"), body: text(20000), published: z.boolean() }), "marketing.write", async (tx, { id: p, published, ...i }, ctx) => {
  if (i.form_id && !(await tx`select 1 from forms where id = ${i.form_id} and org_id = ${ctx.orgId} and business_id = ${i.business_id}`).length) throw new UserError("Choose a form that belongs to the same business.");
  const row = { ...i, form_id: i.form_id ?? null, status: published ? "published" : "draft" };
  if (p) saved(await tx`update landing_pages set ${tx(row)} where id = ${p} and org_id = ${ctx.orgId} returning 1`); else await tx`insert into landing_pages ${tx({ ...row, org_id: ctx.orgId })}`;
});
export const deletePage = action(z.object({ id }), "marketing.write", async (tx, i, ctx) => saved(await tx`delete from landing_pages where id = ${i.id} and org_id = ${ctx.orgId} returning 1`));

export const saveCampaign = action(z.object({ id: optId, name, business_id: id, utm: text(80).toLowerCase().regex(/^[a-z0-9][a-z0-9_-]*$/, "Use letters, numbers, hyphens and underscores"), channel: z.enum(Object.keys(CHANNELS) as [keyof typeof CHANNELS]), status: z.enum(["planned", "active", "finished"]), starts_on: day, ends_on: day, cost: text(20), currency: z.string().regex(/^[A-Z]{3}$/, "Use a three-letter currency code"), goal: text(1000) }), "marketing.write", async (tx, { id: c, cost, ...i }, ctx) => {
  if (i.starts_on && i.ends_on && i.ends_on < i.starts_on) throw new UserError("The campaign ends before it starts.");
  const minor = cost ? toMinor(cost, i.currency) : 0;
  if (minor === null || minor < 0) throw new UserError("Enter the cost as an amount, for example 250.00.");
  const row = { ...i, starts_on: i.starts_on ?? null, ends_on: i.ends_on ?? null, cost_minor: minor };
  if (c) { saved(await tx`update campaigns set ${tx(row)} where id = ${c} and org_id = ${ctx.orgId} returning 1`); return c; }
  return (await tx`insert into campaigns ${tx({ ...row, org_id: ctx.orgId })} returning id`)[0].id as string;
});
export const deleteCampaign = action(z.object({ id }), "marketing.write", async (tx, i, ctx) => saved(await tx`delete from campaigns where id = ${i.id} and org_id = ${ctx.orgId} returning 1`));
export const addLink = action(z.object({ campaign_id: id, label: name, destination: url, source: text(80).toLowerCase().min(1, "Enter a source"), medium: text(80).toLowerCase(), content: text(120), video_url: optUrl, article_url: optUrl }), "marketing.write", async (tx, i, ctx) => {
  await tx`insert into campaign_links ${tx({ ...i, video_url: i.video_url ?? null, article_url: i.article_url ?? null, org_id: ctx.orgId })}`;
});
export const deleteLink = action(z.object({ id }), "marketing.write", async (tx, i, ctx) => saved(await tx`delete from campaign_links where id = ${i.id} and org_id = ${ctx.orgId} returning 1`));

export const saveSource = action(z.object({ id: optId, name: text(80).min(1, "Enter a name") }), "contacts.write", async (tx, i, ctx) => {
  if (i.id) saved(await tx`update lead_sources set name = ${i.name} where id = ${i.id} and org_id = ${ctx.orgId} returning 1`); else await tx`insert into lead_sources (org_id, name) values (${ctx.orgId}, ${i.name})`;
});
export const deleteSource = action(z.object({ id }), "contacts.write", async (tx, i, ctx) => {
  if ((await tx`select 1 from contacts where org_id = ${ctx.orgId} and source_id = ${i.id} union all select 1 from deals where org_id = ${ctx.orgId} and source_id = ${i.id} limit 1`).length) throw new UserError("Contacts or deals use this source. Rename it instead.");
  saved(await tx`delete from lead_sources where id = ${i.id} and org_id = ${ctx.orgId} returning 1`);
});

const rule = text(100).default("");
export const saveSegment = action(z.object({ id: optId, name, business_id: optId, stage: rule, status: rule, source: rule, tag: rule, owner: rule, country: rule, consent: rule, score: rule.refine((v) => !v || (/^\d{1,3}$/.test(v) && Number(v) <= 100), "Enter a score from 0 to 100"), form: rule, campaign: rule }), "marketing.write", async (tx, { id: s, name: n, business_id, ...rules }, ctx) => {
  const used = Object.fromEntries(Object.entries(rules).filter(([, v]) => v));
  if (!Object.keys(used).length && !business_id) throw new UserError("Choose at least one rule.");
  const row = { name: n, business_id: business_id ?? null };
  if (s) saved(await tx`update segments set ${tx(row)}, rules = ${tx.json(used)} where id = ${s} and org_id = ${ctx.orgId} returning 1`); else await tx`insert into segments (org_id, name, business_id, rules) values (${ctx.orgId}, ${n}, ${row.business_id}, ${tx.json(used)})`;
});
export const deleteSegment = action(z.object({ id }), "marketing.write", async (tx, i, ctx) => saved(await tx`delete from segments where id = ${i.id} and org_id = ${ctx.orgId} returning 1`));
export const startSegment = action(z.object({ id, workflow_id: id }), "workflows.write", (tx, i, ctx) => enrollSegment(tx, ctx, i.id, i.workflow_id));
