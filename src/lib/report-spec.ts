import { z } from "zod";
import { date, money } from "./format";

export const REPORT_GROUPS = {
  sales: "Sales analytics", revenue: "Revenue analytics", marketing: "Marketing reports", sponsorship: "Sponsorship reports", activity: "Activity reports", ai: "AI and automation reports",
} as const;
export type ReportGroup = keyof typeof REPORT_GROUPS;
export const SCHEDULE = { daily: "Every day", weekly: "Every week", monthly: "Every month" } as const;
export const REPORT_RANGES = ["today", "yesterday", "7d", "30d", "month", "last_month", "quarter", "year", "custom"] as const;

type Choice = Record<string, string>;
/** What the custom report builder offers. The SQL behind each choice is in src/server/reports.ts; nothing typed by a person ever reaches a query as SQL. */
export const SOURCES = {
  deals: { label: "Deals", measures: { count: "Number of deals", value: "Deal value", average: "Average deal value", weighted: "Weighted value" }, dates: { created: "Created", closed: "Closed", close: "Expected to close" },
    groups: { business: "Business", pipeline: "Pipeline", stage: "Stage", owner: "Owner", source: "Lead source", status: "Status", priority: "Priority", month: "Month" }, status: { open: "Open", won: "Won", lost: "Lost" } },
  contacts: { label: "Contacts", measures: { count: "Number of contacts", score: "Average lead score" }, dates: { created: "Added" },
    groups: { source: "Lead source", stage: "Lifecycle stage", status: "Lead status", owner: "Owner", country: "Country", month: "Month" }, status: { new: "New", working: "Working", qualified: "Qualified", nurture: "Nurture", unqualified: "Unqualified" } },
  payments: { label: "Payments", measures: { net: "Collected, less refunds", count: "Number of payments" }, dates: { received: "Received" }, groups: { business: "Business", client: "Client", method: "Method", month: "Month" }, status: { payment: "Payments only", refund: "Refunds only" } },
  invoices: { label: "Invoices", measures: { total: "Invoiced, with tax", owed: "Still owed", count: "Number of invoices" }, dates: { issued: "Issued", due: "Due" }, groups: { business: "Business", client: "Client", month: "Month" }, status: { open: "Unpaid", paid: "Paid", overdue: "Overdue" } },
  tasks: { label: "Tasks", measures: { count: "Number of tasks" }, dates: { created: "Created", due: "Due", completed: "Completed" }, groups: { business: "Business", assignee: "Assignee", priority: "Priority", month: "Month" }, status: { open: "Open", done: "Done", overdue: "Overdue" } },
  activities: { label: "Activities", measures: { count: "Number of activities" }, dates: { happened: "Happened" }, groups: { business: "Business", type: "Type", person: "Logged by", month: "Month" }, status: {} },
  meetings: { label: "Meetings", measures: { count: "Number of meetings", hours: "Hours booked" }, dates: { starts: "Starts" }, groups: { business: "Business", status: "Status", month: "Month" }, status: { scheduled: "Scheduled", completed: "Completed", canceled: "Canceled", no_show: "No show" } },
} as const satisfies Record<string, { label: string; measures: Choice; dates: Choice; groups: Choice; status: Choice }>;
export type Source = keyof typeof SOURCES;

const range = { range: z.enum(REPORT_RANGES).default("30d"), from: z.string().regex(/^(\d{4}-\d\d-\d\d)?$/).default(""), to: z.string().regex(/^(\d{4}-\d\d-\d\d)?$/).default("") };
export const reportSpec = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("standard"), key: z.string().max(60), ...range }),
  z.object({ kind: z.literal("custom"), source: z.enum(Object.keys(SOURCES) as [Source, ...Source[]]), measure: z.string().max(30), date: z.string().max(30), group: z.string().max(30), split: z.string().max(30).default(""), status: z.string().max(30).default(""), ...range }),
]).superRefine((s, c) => {
  if (s.range === "custom" && (!s.from || !s.to || s.from > s.to)) c.addIssue({ code: "custom", path: ["from"], message: "Choose a start and an end date" });
  if (s.kind !== "custom") return;
  const d = SOURCES[s.source];
  for (const [k, list] of [["measure", d.measures], ["date", d.dates], ["group", d.groups]] as const) if (!Object.hasOwn(list, s[k])) c.addIssue({ code: "custom", path: [k], message: `Choose a ${k} from the list` });
  if (s.split && (!Object.hasOwn(d.groups, s.split) || s.split === s.group)) c.addIssue({ code: "custom", path: ["split"], message: "Choose a different second grouping" });
  if (s.status && !Object.hasOwn(d.status, s.status)) c.addIssue({ code: "custom", path: ["status"], message: "Choose a status from the list" });
});
export type ReportSpec = z.output<typeof reportSpec>;

export type Column = { key: string; label: string; type?: "text" | "number" | "money" | "percent" | "days" | "date" };
/** Money cells are in minor units of the row's currency. A null cell means there is nothing to measure, never zero. */
export type ReportRow = Record<string, string | number | null>;
export type ReportResult = { title: string; about: string; columns: Column[]; rows: ReportRow[]; chart: { label: string; value: string } | null; range: { from: string; to: string } | null };

/** A cell as people read it. */
export function cellText(c: Column, row: ReportRow): string {
  const v = row[c.key];
  if (v === null || v === undefined) return "";
  switch (c.type) {
    case "money": return row.currency ? money(Number(v), String(row.currency)) : String(v);
    case "percent": return `${(Number(v) * 100).toFixed(1)}%`;
    case "days": return Number(v).toFixed(Number.isInteger(v) ? 0 : 1);
    case "date": return date(String(v), "UTC");
    case "number": return Number(v).toLocaleString("en-US");
    default: return String(v);
  }
}
