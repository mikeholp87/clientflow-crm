import { z } from "zod";
import { ACTIVITY, CONSENT, INTERVAL, LEAD_STATUS, LIFECYCLE, PRIORITY, RELATIONSHIP, ROLES, STAGE_FIELDS } from "./constants";

const keys = <T extends Record<string, string>>(o: T) => z.enum(Object.keys(o) as [keyof T & string, ...(keyof T & string)[]]);
export const id = z.uuid();
const optId = z.union([id, z.literal("").transform(() => null)]).nullish().transform((v) => v ?? null);
const text = (max = 200) => z.string().trim().max(max, `Must be ${max} characters or fewer`);
const opt = (max = 200) => text(max).nullish().transform((v) => v || null);
const url = z.string().trim().max(500).nullish().transform((v, c) => {
  if (!v) return null;
  const full = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
  if (!/^https?:\/\/[^\s.]+\.\S+$/i.test(full) || !URL.canParse(full)) {
    c.addIssue({ code: "custom", message: "Enter a valid web address" });
    return z.NEVER;
  }
  return full;
});
const isoDate = z.union([z.iso.date(), z.literal("")]).nullish().transform((v) => v || null);
/** datetime-local value; the server converts it from the user's time zone. */
const localTime = z.union([z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/), z.literal("")]).nullish().transform((v) => v || null);
const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Use a hex color");
const currency = z.string().regex(/^[A-Z]{3}$/);
const timezone = z.string().refine((v) => { try { new Intl.DateTimeFormat("en", { timeZone: v }); return true; } catch { return false; } }, "Unknown time zone");
const custom = z.record(z.string(), z.union([z.string().max(2000), z.number(), z.boolean(), z.null()])).default({});
const emails = z.array(z.email("Enter a valid email address").max(254)).max(20);
const phones = z.array(text(40).min(3)).max(20);

export const contactInput = z.object({
  first_name: text(100), last_name: text(100), emails: emails.default([]), phones: phones.default([]),
  company_id: optId, job_title: opt(), website: url, linkedin_url: url, country: opt(100), city: opt(100),
  timezone: z.union([timezone, z.literal("")]).nullish().transform((v) => v || null), language: opt(50),
  owner_id: optId, source_id: optId, lifecycle_stage: keys(LIFECYCLE).default("lead"), lead_status: keys(LEAD_STATUS).default("new"),
  next_follow_up_at: localTime, business_ids: z.array(id).default([]), custom,
}).refine((c) => c.first_name || c.last_name || c.emails.length, { message: "Enter a name or an email address", path: ["first_name"] });
export const companyInput = z.object({
  name: text().min(1, "Enter a company name"), website: url, industry: opt(100), employee_range: opt(50), revenue_range: opt(50),
  country: opt(100), city: opt(100), description: text(5000).default(""), linkedin_url: url, phone: opt(40),
  parent_id: optId, owner_id: optId, source_id: optId, business_ids: z.array(id).default([]), custom,
});
export const dealInput = z.object({
  title: text().min(1, "Enter a deal title"), business_id: id, pipeline_id: id, stage_id: id,
  company_id: optId, primary_contact_id: optId, owner_id: optId, source_id: optId,
  value: z.string().default("0"), recurring: z.string().default("0"), recurring_interval: keys(INTERVAL).default("month"),
  currency, priority: keys(PRIORITY).default("medium"), expected_close_on: isoDate,
  next_action: opt(300), next_action_at: localTime, lost_reason: opt(300), custom,
});
export const moveDeal = z.object({
  id, stage_id: id, before_id: id.nullish(), lost_reason: opt(300), expected_stage_id: id.optional(),
});
export const taskInput = z.object({
  title: text(300).min(1, "Enter a task title"), description: text(5000).default(""), priority: keys(PRIORITY).default("medium"), due_at: localTime,
  assignee_id: optId, business_id: optId, contact_id: optId, company_id: optId, deal_id: optId,
});
const links = { business_id: optId, contact_id: optId, company_id: optId, deal_id: optId };
export const noteInput = z.object({ body: text(20000).min(1, "Write something first"), ...links });
export const activityInput = z.object({ type: keys(ACTIVITY), subject: text(300).min(1, "Enter a subject"), body: text(20000).default(""), occurred_at: localTime, ...links });
export const relationshipInput = z.object({
  contact_id: id, business_id: id, relationship: keys(RELATIONSHIP), email_consent: keys(CONSENT), consent_source: opt(200),
});
export const bulkInput = z.object({
  ids: z.array(id).min(1).max(1000),
  change: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("owner"), value: optId }),
    z.object({ kind: z.literal("lifecycle_stage"), value: keys(LIFECYCLE) }),
    z.object({ kind: z.literal("lead_status"), value: keys(LEAD_STATUS) }),
    z.object({ kind: z.literal("tag"), value: text(50).min(1) }),
    z.object({ kind: z.literal("untag"), value: id }),
    z.object({ kind: z.literal("archive") }), z.object({ kind: z.literal("restore") }),
  ]),
});
export const businessInput = z.object({
  name: text(120).min(1, "Enter a business name"), website: url, description: text(1000).default(""), color: color.default("#2563EB"),
  logo_url: url, booking_url: url, email_signature: text(5000).default(""), currency: currency.default("USD"), timezone: timezone.default("UTC"),
  revenue_target: z.string().default(""), stalled_after_days: z.coerce.number().int().min(1).max(365).default(14),
});
export const pipelineInput = z.object({
  id: id.optional(), name: text(80).min(1, "Enter a pipeline name"),
  stages: z.array(z.object({
    id: id.optional(), name: text(80).min(1, "Every stage needs a name"), color, kind: z.enum(["open", "won", "lost"]),
    probability: z.coerce.number().int().min(0).max(100), required_fields: z.array(keys(STAGE_FIELDS)).default([]),
    stalled_after_days: z.coerce.number().int().min(1).max(365).nullish().transform((v) => v ?? null),
    auto_task_title: opt(300), auto_task_due_days: z.coerce.number().int().min(0).max(365).default(1),
  })).min(2).max(40).refine((l) => l.some((s) => s.kind === "open") && l.some((s) => s.kind === "won") && l.some((s) => s.kind === "lost"),
    "A pipeline needs at least one open, one won and one lost stage"),
});
export const inviteInput = z.object({
  email: z.email("Enter a valid email address"), role: keys(ROLES).exclude(["owner"]), all_businesses: z.boolean(), business_ids: z.array(id).default([]),
}).refine((v) => v.all_businesses || v.business_ids.length, { message: "Choose at least one business", path: ["business_ids"] });
export const customFieldInput = z.object({
  entity: z.enum(["contact", "company", "deal"]), label: text(80).min(1, "Enter a label"), type: z.enum(["text", "number", "date", "boolean", "select"]),
  options: z.array(text(100).min(1)).max(100).default([]),
}).refine((v) => v.type !== "select" || v.options.length, { message: "Add at least one option", path: ["options"] });
export const profileInput = z.object({ full_name: text(120), timezone });
export const password = z.string().min(10, "Use at least 10 characters").max(72, "Use 72 characters or fewer");
