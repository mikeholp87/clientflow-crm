"use client";
import { useRouter } from "next/navigation";
import * as A from "@/app/actions/crm";
import { useApp } from "./app-context";
import { named, opts, RecordForm, type Field } from "./form";
import { ACTIVITY, CURRENCIES, EMPLOYEE_RANGES, INTERVAL, LEAD_STATUS, LIFECYCLE, LOST_REASONS, PRIORITY, REVENUE_RANGES, TIMEZONES } from "@/lib/constants";
import { fromMinor, toLocal } from "@/lib/format";
import type { CustomField } from "@/server/crm/records";

type Rec = Record<string, unknown>;
type Props = { record?: Rec & { id?: string }; preset?: Rec; labels?: Record<string, string | null | undefined>; onDone?: () => void };
const str = (v: unknown) => (v == null ? "" : String(v));

const customFields = (all: CustomField[], entity: string): Field[] => all.filter((f) => f.entity === entity).map((f) => ({
  name: `custom.${f.key}`, label: f.label, type: f.type === "select" ? "select" : f.type === "boolean" ? "checkbox" : (f.type as "text" | "number" | "date"),
  options: f.type === "select" ? [{ value: "", label: "Not set" }, ...f.options.map((o) => ({ value: o, label: o }))] : undefined,
}));
const customDefaults = (all: CustomField[], entity: string, rec?: Rec) => Object.fromEntries(all.filter((f) => f.entity === entity).map((f) => {
  const v = (rec?.custom as Rec | undefined)?.[f.key];
  return [f.key, f.type === "boolean" ? !!v : str(v)];
}));
const pick = (r: Rec, names: string[]) => Object.fromEntries(names.map((n) => [n, str(r[n])]));

function useDone<T>(onDone?: () => void, href?: (id: T) => string) {
  const router = useRouter();
  return (id: T) => { onDone?.(); if (href) router.push(href(id)); else router.refresh(); };
}

export function ContactForm({ record, preset = {}, labels, onDone }: Props) {
  const { ctx, lookups } = useApp();
  const done = useDone<string | void>(onDone, record ? undefined : (id) => `/contacts/${id}`);
  const r = { ...preset, ...record };
  return <RecordForm labels={labels} onDone={done} success={record ? "Contact saved" : "Contact created"} submitLabel={record ? "Save" : "Create contact"}
    submit={(v: never) => (record ? A.updateContact({ id: record.id!, input: v }) : A.createContact(v)) as never}
    defaults={{ ...pick(r, ["first_name", "last_name", "company_id", "job_title", "website", "linkedin_url", "country", "city", "timezone", "language", "source_id"]),
      owner_id: str(record ? r.owner_id : ctx.userId), lifecycle_stage: str(r.lifecycle_stage) || "lead", lead_status: str(r.lead_status) || "new",
      emails: (r.emails as string[]) ?? [], phones: (r.phones as string[]) ?? [], next_follow_up_at: toLocal(r.next_follow_up_at as string, ctx.timezone),
      business_ids: ctx.businessId ? [ctx.businessId] : [], custom: customDefaults(lookups.fields, "contact", r) }}
    fields={[
      { name: "first_name", label: "First name" }, { name: "last_name", label: "Last name" },
      { name: "emails", label: "Email addresses", type: "list", hint: "One per line. The first is primary." }, { name: "phones", label: "Phone numbers", type: "list", hint: "One per line." },
      { name: "company_id", label: "Company", type: "company" }, { name: "job_title", label: "Job title" },
      { name: "lifecycle_stage", label: "Lifecycle stage", type: "select", options: opts(LIFECYCLE) }, { name: "lead_status", label: "Lead status", type: "select", options: opts(LEAD_STATUS) },
      { name: "source_id", label: "Lead source", type: "select", options: named(lookups.sources, "Not recorded") }, { name: "owner_id", label: "Owner", type: "select", options: named(lookups.members, "Unassigned") },
      { name: "next_follow_up_at", label: "Next follow-up", type: "datetime-local", hint: ctx.timezone }, { name: "timezone", label: "Time zone", type: "select", options: [{ value: "", label: "Unknown" }, ...TIMEZONES.map((t) => ({ value: t, label: t }))] },
      { name: "website", label: "Website" }, { name: "linkedin_url", label: "LinkedIn" }, { name: "city", label: "City" }, { name: "country", label: "Country" }, { name: "language", label: "Preferred language" },
      ...customFields(lookups.fields, "contact"),
      ...(record ? [] : [{ name: "business_ids", label: "Businesses", type: "checks" as const, options: named(ctx.businesses) }]),
    ]} />;
}

export function CompanyForm({ record, preset = {}, labels, onDone }: Props) {
  const { ctx, lookups } = useApp();
  const done = useDone<string | void>(onDone, record ? undefined : (id) => `/companies/${id}`);
  const r = { ...preset, ...record };
  return <RecordForm labels={labels} onDone={done} success={record ? "Company saved" : "Company created"} submitLabel={record ? "Save" : "Create company"}
    submit={(v: never) => (record ? A.updateCompany({ id: record.id!, input: v }) : A.createCompany(v)) as never}
    defaults={{ ...pick(r, ["name", "website", "industry", "employee_range", "revenue_range", "country", "city", "description", "linkedin_url", "phone", "parent_id", "source_id"]),
      owner_id: str(record ? r.owner_id : ctx.userId), business_ids: ctx.businessId ? [ctx.businessId] : [], custom: customDefaults(lookups.fields, "company", r) }}
    fields={[
      { name: "name", label: "Company name", required: true }, { name: "website", label: "Website", hint: "The domain is used to prevent duplicates." },
      { name: "industry", label: "Industry" }, { name: "phone", label: "Public phone" },
      { name: "employee_range", label: "Employees", type: "select", options: [{ value: "", label: "Unknown" }, ...EMPLOYEE_RANGES.map((v) => ({ value: v, label: v }))] },
      { name: "revenue_range", label: "Annual revenue", type: "select", options: [{ value: "", label: "Unknown" }, ...REVENUE_RANGES.map((v) => ({ value: v, label: v }))] },
      { name: "city", label: "City" }, { name: "country", label: "Country" }, { name: "linkedin_url", label: "LinkedIn" }, { name: "parent_id", label: "Parent company", type: "company" },
      { name: "source_id", label: "Lead source", type: "select", options: named(lookups.sources, "Not recorded") }, { name: "owner_id", label: "Owner", type: "select", options: named(lookups.members, "Unassigned") },
      { name: "description", label: "Description", type: "textarea" }, ...customFields(lookups.fields, "company"),
      ...(record ? [] : [{ name: "business_ids", label: "Businesses", type: "checks" as const, options: named(ctx.businesses) }]),
    ]} />;
}

export function DealForm({ record, preset = {}, labels, onDone }: Props) {
  const { ctx, lookups, pipelines } = useApp();
  const done = useDone<string | void>(onDone, record ? undefined : (id) => `/deals/${id}`);
  const r = { ...preset, ...record };
  const business = ctx.businesses.find((b) => b.id === (r.business_id ?? ctx.businessId)) ?? ctx.businesses[0];
  const pipeline = pipelines.find((p) => p.id === r.pipeline_id) ?? pipelines[0];
  if (!business || !pipeline) return <p className="text-sm text-muted-foreground">Create a business and a pipeline first.</p>;
  const currency = str(r.currency) || business.currency;
  return <RecordForm labels={labels} onDone={done} success={record ? "Deal saved" : "Deal created"} submitLabel={record ? "Save" : "Create deal"}
    submit={(v: never) => (record ? A.updateDeal({ id: record.id!, input: v }) : A.createDeal(v)) as never}
    onChange={(v, set) => {
      const p = pipelines.find((x) => x.id === v.pipeline_id);
      if (p && !p.stages.some((s) => s.id === v.stage_id)) set("stage_id", p.stages[0]?.id);
    }}
    defaults={{ ...pick(r, ["title", "company_id", "primary_contact_id", "source_id", "expected_close_on", "next_action", "lost_reason"]), business_id: business.id, pipeline_id: pipeline.id,
      stage_id: str(r.stage_id) || pipeline.stages[0]?.id, currency, value: record ? fromMinor(r.value_minor as number, currency) : "", recurring: record ? fromMinor(r.recurring_minor as number, currency) : "",
      recurring_interval: str(r.recurring_interval) || "month", priority: str(r.priority) || "medium", owner_id: str(record ? r.owner_id : ctx.userId),
      next_action_at: toLocal(r.next_action_at as string, ctx.timezone), custom: customDefaults(lookups.fields, "deal", r) }}
    fields={(v) => {
      const stages = pipelines.find((p) => p.id === v.pipeline_id)?.stages ?? [];
      return [
        { name: "title", label: "Deal title", required: true, wide: true },
        { name: "business_id", label: "Business", type: "select", options: named(ctx.businesses) }, { name: "pipeline_id", label: "Pipeline", type: "select", options: named(pipelines) },
        { name: "stage_id", label: "Stage", type: "select", options: named(stages) }, { name: "priority", label: "Priority", type: "select", options: opts(PRIORITY) },
        ...(stages.find((s) => s.id === v.stage_id)?.kind === "lost" ? [{ name: "lost_reason", label: "Lost reason", required: true, wide: true, list: LOST_REASONS }] : []),
        { name: "company_id", label: "Company", type: "company" }, { name: "primary_contact_id", label: "Primary contact", type: "contact" },
        { name: "value", label: "One-time value", placeholder: "0.00" }, { name: "currency", label: "Currency", type: "select", options: [...new Set([currency, ...CURRENCIES])].map((c) => ({ value: c, label: c })) },
        { name: "recurring", label: "Recurring value", placeholder: "0.00", hint: "Tracked separately from the one-time value." }, { name: "recurring_interval", label: "Billed", type: "select", options: opts(INTERVAL) },
        { name: "expected_close_on", label: "Expected close", type: "date" }, { name: "owner_id", label: "Owner", type: "select", options: named(lookups.members, "Unassigned") },
        { name: "next_action", label: "Next action" }, { name: "next_action_at", label: "Next action due", type: "datetime-local", hint: ctx.timezone },
        { name: "source_id", label: "Lead source", type: "select", options: named(lookups.sources, "Not recorded") }, ...customFields(lookups.fields, "deal"),
      ] as Field[];
    }} />;
}

export function TaskForm({ record, preset = {}, labels, onDone }: Props) {
  const { ctx, lookups } = useApp();
  const done = useDone<string | void>(onDone);
  const r = { ...preset, ...record };
  return <RecordForm labels={labels} onDone={done} success={record ? "Task saved" : "Task created"} submitLabel={record ? "Save" : "Create task"}
    submit={(v: never) => { const input = { ...(v as Rec), deal_id: r.deal_id ?? null } as never; return (record ? A.updateTask({ id: record.id!, input }) : A.createTask(input)) as never; }}
    defaults={{ ...pick(r, ["title", "description", "contact_id", "company_id"]), business_id: str(r.business_id ?? ctx.businessId), priority: str(r.priority) || "medium", assignee_id: str(record ? r.assignee_id : ctx.userId), due_at: toLocal(r.due_at as string, ctx.timezone) }}
    fields={[
      { name: "title", label: "Task", required: true, wide: true }, { name: "due_at", label: "Due", type: "datetime-local", hint: ctx.timezone }, { name: "priority", label: "Priority", type: "select", options: opts(PRIORITY) },
      { name: "assignee_id", label: "Assignee", type: "select", options: named(lookups.members, "Unassigned") }, { name: "business_id", label: "Business", type: "select", options: named(ctx.businesses, "None") },
      { name: "contact_id", label: "Contact", type: "contact" }, { name: "company_id", label: "Company", type: "company" }, { name: "description", label: "Details", type: "textarea" },
    ]} />;
}

export function ActivityForm({ preset = {}, onDone }: Props) {
  const { ctx } = useApp();
  return <RecordForm onDone={useDone(onDone)} success="Activity logged" submitLabel="Log activity"
    submit={(v: never) => A.logActivity({ ...(v as Rec), ...preset } as never)}
    defaults={{ type: "call", subject: "", body: "", occurred_at: toLocal(new Date(), ctx.timezone) }}
    fields={[{ name: "type", label: "Type", type: "select", options: opts(ACTIVITY) }, { name: "occurred_at", label: "When", type: "datetime-local", hint: ctx.timezone },
      { name: "subject", label: "Subject", required: true, wide: true }, { name: "body", label: "Details", type: "textarea" }]} />;
}
