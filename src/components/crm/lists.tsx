"use client";
import { Download, Upload } from "lucide-react";
import Link from "@/components/link";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { bulkContacts } from "@/app/actions/crm";
import { Button } from "@/components/ui/button";
import type { ContactRow } from "@/server/crm/contacts";
import type { CompanyRow, DealRow } from "@/server/crm/records";
import { LEAD_STATUS, LIFECYCLE, PRIORITY } from "@/lib/constants";
import { recurring } from "@/lib/deal-format";
import { ago, date, money } from "@/lib/format";
import { useApp, useCan } from "./app-context";
import { DataTable, useListParams, type Column, type SavedView } from "./data-table";
import { ActionButton, FormDialog, named, opts, Select } from "./form";
import { CompanyForm, ContactForm, DealForm } from "./record-forms";
import { Empty, linkClass, Page, Pill } from "./ui";

type List<T> = { data: { rows: T[]; total: number; page: number; size: number }; views: SavedView[] };
const dash = <span className="text-muted-foreground">-</span>;

export function ContactsList({ data, views, visibility, leads }: List<ContactRow> & { visibility?: Record<string, boolean>; leads?: boolean }) {
  const { ctx, lookups } = useApp();
  const { params } = useListParams();
  const [open, setOpen] = useState(false);
  const canWrite = useCan("contacts.write"), canDelete = useCan("contacts.delete"), canExport = useCan("contacts.export"), canImport = useCan("contacts.import");
  const columns = useMemo<Column<ContactRow>[]>(() => [
    { id: "name", header: "Name", sort: "name", cell: (r) => <Link className={linkClass} href={`/contacts/${r.id}`}>{r.full_name || r.primary_email || "Unnamed"}</Link> },
    { id: "email", header: "Email", sort: "email", cell: (r) => r.primary_email ?? dash }, { id: "phone", header: "Phone", hidden: true, cell: (r) => r.phone ?? dash },
    { id: "company", header: "Company", cell: (r) => (r.company_id && r.company_name ? <Link className="hover:underline" href={`/companies/${r.company_id}`}>{r.company_name}</Link> : dash) },
    { id: "title", header: "Job title", hidden: true, cell: (r) => r.job_title ?? dash },
    { id: "stage", header: "Lifecycle", cell: (r) => LIFECYCLE[r.lifecycle_stage as keyof typeof LIFECYCLE] }, { id: "status", header: "Lead status", hidden: !leads, cell: (r) => LEAD_STATUS[r.lead_status as keyof typeof LEAD_STATUS] },
    { id: "score", header: "Score", sort: "score", numeric: true, hidden: true, cell: (r) => r.lead_score ?? "Not scored" },
    { id: "businesses", header: "Businesses", cell: (r) => <span className="flex gap-1">{ctx.businesses.filter((b) => r.business_ids.includes(b.id)).map((b) => <span key={b.id} title={b.name} role="img" aria-label={b.name} className="size-2.5 rounded-full" style={{ background: b.color }} />)}</span> },
    { id: "tags", header: "Tags", cell: (r) => <span className="flex gap-1">{r.tags.slice(0, 3).map((t) => <Pill key={t.name} color={t.color}>{t.name}</Pill>)}</span> },
    { id: "owner", header: "Owner", cell: (r) => r.owner_name ?? dash }, { id: "source", header: "Source", hidden: !leads, cell: (r) => r.source_name ?? dash },
    { id: "country", header: "Country", hidden: true, cell: (r) => r.country ?? dash },
    { id: "contacted", header: "Last contacted", sort: "contacted", cell: (r) => <span suppressHydrationWarning>{ago(r.last_contacted_at)}</span> },
    { id: "follow_up", header: "Next follow-up", sort: "follow_up", hidden: !leads, cell: (r) => date(r.next_follow_up_at, ctx.timezone) || dash },
    { id: "created", header: "Created", sort: "created", cell: (r) => date(r.created_at, ctx.timezone) },
  ], [ctx, leads]);
  const bulk = (ids: string[], clear: () => void) => {
    const run = async (change: Parameters<typeof bulkContacts>[0]["change"], message: string) => { const r = await bulkContacts({ ids, change }); if (r.ok) { toast.success(message); clear(); } else toast.error(r.error); };
    return <>
      <Select aria-label="Assign owner" className="w-auto" value="" onChange={(e) => void run({ kind: "owner", value: e.target.value === "none" ? "" : e.target.value }, "Owner updated")} options={[{ value: "", label: "Assign owner" }, { value: "none", label: "Unassigned" }, ...named(lookups.members)]} />
      <Select aria-label="Set lifecycle stage" className="w-auto" value="" onChange={(e) => void run({ kind: "lifecycle_stage", value: e.target.value as "lead" }, "Lifecycle updated")} options={[{ value: "", label: "Set lifecycle" }, ...opts(LIFECYCLE)]} />
      <Select aria-label="Set lead status" className="w-auto" value="" onChange={(e) => void run({ kind: "lead_status", value: e.target.value as "new" }, "Status updated")} options={[{ value: "", label: "Set status" }, ...opts(LEAD_STATUS)]} />
      <form onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); void run({ kind: "tag", value: String(f.get("tag")) }, "Tag added"); }}><input name="tag" required maxLength={50} list="all-tags" aria-label="Add tag" placeholder="Add tag, press Enter" className="h-8 w-44 rounded-lg border border-input bg-card px-2 text-sm text-foreground" /><datalist id="all-tags">{lookups.tags.map((t) => <option key={t.id} value={t.name} />)}</datalist></form>
      {canDelete && (params.get("archived") === "1" ? <ActionButton size="sm" variant="outline" run={() => bulkContacts({ ids, change: { kind: "restore" } })} success="Contacts restored" onDone={clear}>Restore</ActionButton>
        : <ActionButton size="sm" variant="outline" confirm={`Archive ${ids.length} contacts? You can restore them later.`} run={() => bulkContacts({ ids, change: { kind: "archive" } })} success="Contacts archived" onDone={clear}>Archive</ActionButton>)}
    </>;
  };
  return (
    <Page title={leads ? "Leads" : "Contacts"} count={data.total} actions={<>
      {!leads && canDelete && <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/contacts/duplicates" />}>Find duplicates</Button>}
      {!leads && canImport && <Button variant="outline" size="sm" nativeButton={false} render={<Link href="/contacts/import" />}><Upload />Import</Button>}
      {canExport && <Button variant="outline" size="sm" nativeButton={false} render={<a href={`/api/contacts/export?${params}${leads ? "&leads=1" : ""}`} download />}><Download />Export</Button>}
      {canWrite && <Button size="sm" onClick={() => setOpen(true)}>New {leads ? "lead" : "contact"}</Button>}</>}>
      <DataTable entity={leads ? undefined : "contacts"} {...data} columns={columns} views={views} visibility={leads ? undefined : visibility} search="Search name, email or title" bulk={canWrite ? bulk : undefined}
        filters={[
          { name: "stage", label: "Any lifecycle", options: opts(LIFECYCLE) }, { name: "status", label: "Any status", options: opts(LEAD_STATUS) }, { name: "owner", label: "Any owner", options: [{ value: "none", label: "Unassigned" }, ...named(lookups.members)] },
          { name: "source", label: "Any source", options: named(lookups.sources) }, { name: "tag", label: "Any tag", options: named(lookups.tags) }, { name: "follow_up", label: "Any follow-up", options: [{ value: "due", label: "Follow-up due" }] },
          { name: "from", label: "Created from", type: "date" }, { name: "to", label: "to", type: "date" }, ...(leads ? [] : [{ name: "archived", label: "Active", options: [{ value: "1", label: "Archived" }] }])]}
        empty={<Empty title={leads ? "No leads yet" : "No contacts yet"}>{canWrite && <>Create one, or <Link className="text-primary hover:underline" href="/contacts/import">import a CSV</Link> from HubSpot, HighLevel, Google Contacts or a spreadsheet.</>}</Empty>} />
      <FormDialog title={leads ? "New lead" : "New contact"} open={open} onOpenChange={setOpen}><ContactForm onDone={() => setOpen(false)} /></FormDialog>
    </Page>
  );
}

export function CompaniesList({ data, views }: List<CompanyRow>) {
  const { ctx, lookups } = useApp();
  const [open, setOpen] = useState(false);
  const canWrite = useCan("contacts.write");
  const columns = useMemo<Column<CompanyRow>[]>(() => [
    { id: "name", header: "Name", sort: "name", cell: (r) => <Link className={linkClass} href={`/companies/${r.id}`}>{r.name}</Link> }, { id: "domain", header: "Domain", cell: (r) => r.domain ?? dash },
    { id: "industry", header: "Industry", sort: "industry", cell: (r) => r.industry ?? dash }, { id: "size", header: "Employees", hidden: true, cell: (r) => r.employee_range ?? dash },
    { id: "location", header: "Location", cell: (r) => [r.city, r.country].filter(Boolean).join(", ") || dash }, { id: "contacts", header: "Contacts", numeric: true, cell: (r) => r.contacts },
    { id: "deals", header: "Open deals", numeric: true, cell: (r) => r.open_deals }, { id: "owner", header: "Owner", cell: (r) => r.owner_name ?? dash }, { id: "created", header: "Created", sort: "created", cell: (r) => date(r.created_at, ctx.timezone) },
  ], [ctx.timezone]);
  return (
    <Page title="Companies" count={data.total} actions={canWrite && <Button size="sm" onClick={() => setOpen(true)}>New company</Button>}>
      <DataTable entity="companies" {...data} columns={columns} views={views} search="Search name, domain or industry" filters={[{ name: "owner", label: "Any owner", options: named(lookups.members) }, { name: "archived", label: "Active", options: [{ value: "1", label: "Archived" }] }]}
        empty={<Empty title="No companies yet">Companies are also created automatically when you import contacts with a company column.</Empty>} />
      <FormDialog title="New company" open={open} onOpenChange={setOpen}><CompanyForm onDone={() => setOpen(false)} /></FormDialog>
    </Page>
  );
}

export function DealsList({ data, views }: List<DealRow>) {
  const { ctx, lookups, pipelines } = useApp();
  const [open, setOpen] = useState(false);
  const canWrite = useCan("deals.write");
  const columns = useMemo<Column<DealRow>[]>(() => [
    { id: "title", header: "Deal", sort: "title", cell: (r) => <Link className={linkClass} href={`/deals/${r.id}`}>{r.title}</Link> }, { id: "stage", header: "Stage", cell: (r) => <Pill color={r.stage_color}>{r.stage_name}</Pill> },
    { id: "company", header: "Company", cell: (r) => r.company_name ?? dash }, { id: "contact", header: "Contact", cell: (r) => r.contact_name ?? dash }, { id: "value", header: "One-time value", sort: "value", numeric: true, cell: (r) => money(r.value_minor, r.currency) },
    { id: "recurring", header: "Recurring", numeric: true, cell: (r) => recurring(r) ?? dash }, { id: "business", header: "Business", cell: (r) => ctx.businesses.find((b) => b.id === r.business_id)?.name ?? dash },
    { id: "close", header: "Expected close", sort: "close", cell: (r) => date(r.expected_close_on, ctx.timezone) || dash }, { id: "next", header: "Next action", cell: (r) => r.next_action || (r.status === "open" ? <span className="text-warning">None set</span> : dash) },
    { id: "owner", header: "Owner", cell: (r) => r.owner_name ?? dash }, { id: "activity", header: "Last activity", sort: "activity", cell: (r) => <span suppressHydrationWarning className={r.stalled ? "text-warning" : undefined}>{ago(r.last_activity_at)}{r.stalled && " (stalled)"}</span> },
    { id: "lost", header: "Lost reason", hidden: true, cell: (r) => r.lost_reason ?? dash }, { id: "priority", header: "Priority", hidden: true, cell: (r) => PRIORITY[r.priority as keyof typeof PRIORITY] },
  ], [ctx]);
  return (
    <Page title="Deals" count={data.total} actions={<><Button variant="outline" size="sm" nativeButton={false} render={<Link href="/pipelines" />}>Board view</Button>{canWrite && <Button size="sm" onClick={() => setOpen(true)}>New deal</Button>}</>}>
      <DataTable entity="deals" {...data} columns={columns} views={views} search="Search deal or company" filters={[
        { name: "status", label: "Any status", options: [{ value: "open", label: "Open" }, { value: "won", label: "Won" }, { value: "lost", label: "Lost" }] }, { name: "pipeline", label: "Any pipeline", options: named(pipelines) }, { name: "owner", label: "Any owner", options: named(lookups.members) },
        { name: "stalled", label: "Any activity", options: [{ value: "1", label: "Stalled" }] }, { name: "no_action", label: "Any next action", options: [{ value: "1", label: "No next action" }] }, { name: "from", label: "Closed from", type: "date" }, { name: "to", label: "to", type: "date" }, { name: "archived", label: "Active", options: [{ value: "1", label: "Archived" }] }]}
        empty={<Empty title="No deals yet">Create a deal to start tracking its value, stage and next action.</Empty>} />
      <FormDialog title="New deal" open={open} onOpenChange={setOpen}><DealForm onDone={() => setOpen(false)} /></FormDialog>
    </Page>
  );
}
