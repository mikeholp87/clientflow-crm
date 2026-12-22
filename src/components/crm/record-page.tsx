"use client";
import { ArrowRightLeft, Check, FileText, GitMerge, Mail, MessageSquare, Phone, Pin, Plus, Trash2, Upload, Users, X } from "lucide-react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import * as A from "@/app/actions/crm";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { TaskRow, TimelineItem } from "@/server/crm/records";
import { CONSENT, PROJECT_STATUS, RELATIONSHIP } from "@/lib/constants";
import { date } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useApp, useCan } from "./app-context";
import { ActionButton, FormDialog, opts, RecordForm, Select } from "./form";
import { ActivityForm, CompanyForm, ContactForm, DealForm, TaskForm } from "./record-forms";
import { Empty, linkClass, Panel, Pill } from "./ui";

type Entity = "contact" | "company" | "deal";
type Link_ = Record<string, unknown>;
const ICONS = { note: FileText, call: Phone, email: Mail, meeting: Users, message: MessageSquare, other: FileText, created: Plus, stage_changed: ArrowRightLeft, task_completed: Check, merged: GitMerge, imported: Upload };

export function Timeline({ items, link, readOnly }: { items: TimelineItem[]; link: Link_; readOnly?: boolean }) {
  const { ctx } = useApp();
  const router = useRouter();
  const canWrite = useCan("tasks.write") && !readOnly;
  const [body, setBody] = useState("");
  const [logging, setLogging] = useState(false);
  const [pending, start] = useTransition();
  return (
    <Panel title="Timeline" actions={canWrite && <Button size="sm" variant="outline" onClick={() => setLogging(true)}>Log call or meeting</Button>}>
      {canWrite && (
        <form className="mb-4 grid gap-2" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await A.addNote({ body, ...link } as never); if (r.ok) { setBody(""); router.refresh(); } else toast.error(r.error); }); }}>
          <Textarea aria-label="Add a note" placeholder="Add a note" value={body} onChange={(e) => setBody(e.target.value)} rows={2} /><div><Button size="sm" type="submit" disabled={pending || !body.trim()}>{pending ? "Saving" : "Add note"}</Button></div>
        </form>)}
      {items.length === 0 ? <Empty title="No activity yet" /> : (
        <ol className="grid gap-4">{items.map((i) => { const Icon = ICONS[i.type as keyof typeof ICONS] ?? FileText; return (
          <li key={i.id} className="grid grid-cols-[1.5rem_1fr] gap-2 text-sm">
            <Icon className="mt-0.5 size-4 text-muted-foreground" aria-hidden />
            <div className="min-w-0"><div className="flex items-baseline gap-2"><span className="font-medium">{i.subject}</span>{i.pinned && <Pill>Pinned</Pill>}
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">{date(i.at, ctx.timezone, true)}</span></div>
              {i.body && <p className="mt-0.5 break-words whitespace-pre-wrap">{i.body}</p>}
              <div className="flex items-center gap-2 text-xs text-muted-foreground">{i.actor ?? "System"}{i.deal_id && i.deal_title && link.deal_id !== i.deal_id && <Link href={`/deals/${i.deal_id}`} className="hover:underline">{i.deal_title}</Link>}
                {i.kind === "note" && canWrite && <span className="ml-auto flex">
                  <ActionButton size="icon-sm" variant="ghost" aria-label={i.pinned ? "Unpin note" : "Pin note"} run={() => A.pinNote({ id: i.id, pinned: !i.pinned })}><Pin /></ActionButton>
                  {(i.mine || ctx.orgWide) && <ActionButton size="icon-sm" variant="ghost" aria-label="Delete note" confirm="Delete this note permanently?" run={() => A.deleteNote({ id: i.id })}><Trash2 /></ActionButton>}</span>}</div>
            </div>
          </li>); })}</ol>)}
      <FormDialog title="Log activity" open={logging} onOpenChange={setLogging}><ActivityForm preset={link} onDone={() => setLogging(false)} /></FormDialog>
    </Panel>
  );
}

export function TaskList({ tasks, link, showLinks }: { tasks: TaskRow[]; link?: Link_; showLinks?: boolean }) {
  const { ctx } = useApp();
  const canWrite = useCan("tasks.write");
  const [editing, setEditing] = useState<TaskRow | "new" | null>(null);
  const [now] = useState(() => Date.now());
  return (
    <>
      {tasks.length === 0 ? <p className="py-2 text-sm text-muted-foreground">No tasks here.</p> : (
        <ul className="divide-y">{tasks.map((t) => { const late = !t.completed_at && t.due_at && new Date(t.due_at).getTime() < now; return (
          <li key={t.id} className="flex items-start gap-2.5 py-2 text-sm">
            <ActionButton size="icon-sm" variant="outline" className={cn("mt-0.5 size-5 rounded-full", t.completed_at && "bg-primary text-primary-foreground")} disabled={!canWrite} aria-label={t.completed_at ? `Reopen ${t.title}` : `Complete ${t.title}`} run={() => A.completeTask({ id: t.id, done: !t.completed_at })}>{t.completed_at && <Check className="size-3" />}</ActionButton>
            <div className="min-w-0 flex-1"><button type="button" disabled={!canWrite} onClick={() => setEditing(t)} className={cn("text-left outline-none hover:text-primary focus-visible:underline", t.completed_at && "text-muted-foreground line-through")}>{t.title}</button>
              <p className="flex flex-wrap gap-x-2 text-xs text-muted-foreground">{t.due_at && <span suppressHydrationWarning className={late ? "font-medium text-destructive" : undefined}>{late ? "Overdue, " : ""}{date(t.due_at, ctx.timezone, true)}</span>}{t.snoozed_until && new Date(t.snoozed_until).getTime() > now && <span>Snoozed to {date(t.snoozed_until, ctx.timezone)}</span>}
                {t.priority === "high" && <span className="font-medium text-destructive">High priority</span>}{t.assignee_name && <span>{t.assignee_name}</span>}
                {showLinks && t.contact_id && t.contact_name && <Link className="hover:underline" href={`/contacts/${t.contact_id}`}>{t.contact_name}</Link>}{showLinks && t.deal_id && t.deal_title && <Link className="hover:underline" href={`/deals/${t.deal_id}`}>{t.deal_title}</Link>}</p></div>
            {canWrite && !t.completed_at && <Select aria-label={`Snooze ${t.title}`} className="w-24" value="" onChange={async (e) => { const r = await A.snoozeTask({ id: t.id, days: Number(e.target.value) }); if (r.ok) toast.success("Snoozed"); else toast.error(r.error); }} options={[{ value: "", label: "Snooze" }, { value: "1", label: "1 day" }, { value: "3", label: "3 days" }, { value: "7", label: "1 week" }]} />}
            {canWrite && <ActionButton size="icon-sm" variant="ghost" aria-label={`Delete ${t.title}`} confirm="Delete this task permanently?" run={() => A.deleteTask({ id: t.id })}><Trash2 /></ActionButton>}
          </li>); })}</ul>)}
      {link && canWrite && <Button size="sm" variant="outline" className="mt-2" onClick={() => setEditing("new")}><Plus />Add task</Button>}
      <FormDialog title={editing === "new" ? "New task" : "Edit task"} open={!!editing} onOpenChange={() => setEditing(null)}>
        <TaskForm record={editing && editing !== "new" ? (editing as never) : undefined} preset={link} labels={editing && editing !== "new" ? { contact_id: editing.contact_name, company_id: editing.company_name } : (link?.labels as never)} onDone={() => setEditing(null)} /></FormDialog>
    </>
  );
}

export function TagEditor({ entity, id, tags }: { entity: Entity; id: string; tags: { name: string; color: string }[] }) {
  const { lookups } = useApp();
  const can = useCan(entity === "deal" ? "deals.write" : "contacts.write");
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.map((t) => <span key={t.name} className="inline-flex items-center"><Pill color={t.color}>{t.name}</Pill>{can && <ActionButton variant="ghost" size="icon-sm" className="size-5" aria-label={`Remove tag ${t.name}`} run={() => A.setTag({ entity, id, name: t.name, on: false })}><X className="size-3" /></ActionButton>}</span>)}
      {can && <form onSubmit={async (e) => { e.preventDefault(); const el = e.currentTarget, r = await A.setTag({ entity, id, name: String(new FormData(el).get("tag")), on: true }); if (r.ok) el.reset(); else toast.error(r.error); }}>
        <input name="tag" required maxLength={50} list={`tags-${id}`} aria-label="Add tag" placeholder="Add tag" className="h-6 w-24 rounded-md border border-dashed bg-transparent px-1.5 text-xs outline-none focus-visible:border-ring" /><datalist id={`tags-${id}`}>{lookups.tags.map((t) => <option key={t.id} value={t.name} />)}</datalist></form>}
    </div>
  );
}

const FORMS = { contact: ContactForm, company: CompanyForm, deal: DealForm };
export function RecordActions({ entity, record, labels, archived }: { entity: Entity; record: Record<string, unknown> & { id: string }; labels: Record<string, string | null>; archived: boolean }) {
  const [open, setOpen] = useState<"edit" | "deal" | null>(null);
  const canEdit = useCan(entity === "deal" ? "deals.write" : "contacts.write"), canArchive = useCan(entity === "deal" ? "deals.write" : "contacts.delete"), canDeal = useCan("deals.write");
  const Form = FORMS[entity];
  const preset = entity === "contact" ? { primary_contact_id: record.id, company_id: record.company_id } : { company_id: record.id };
  const archive = (on: boolean) => entity === "contact" ? A.bulkContacts({ ids: [record.id], change: { kind: on ? "archive" : "restore" } }) : A.setArchived({ entity, id: record.id, archived: on });
  return (
    <>
      {entity !== "deal" && canDeal && !archived && <Button variant="outline" size="sm" onClick={() => setOpen("deal")}>New deal</Button>}
      {canArchive && <ActionButton<unknown> variant="outline" size="sm" confirm={archived ? undefined : "Archive this record? You can restore it later."} run={() => archive(!archived)} success={archived ? "Restored" : "Archived"}>{archived ? "Restore" : "Archive"}</ActionButton>}
      {canEdit && !archived && <Button size="sm" onClick={() => setOpen("edit")}>Edit</Button>}
      <FormDialog title={`Edit ${entity}`} open={open === "edit"} onOpenChange={() => setOpen(null)}><Form record={record} labels={labels} onDone={() => setOpen(null)} /></FormDialog>
      <FormDialog title="New deal" open={open === "deal"} onOpenChange={() => setOpen(null)}><DealForm preset={preset} labels={entity === "contact" ? { primary_contact_id: String(record.full_name || (record.emails as string[])?.[0] || ""), company_id: labels.company_id } : { company_id: String(record.name) }} onDone={() => setOpen(null)} /></FormDialog>
    </>
  );
}

export type Relationship = { business_id: string; relationship: string; email_consent: string; consent_source: string | null; started_at: Date };
export function Relationships({ contactId, items }: { contactId: string; items: Relationship[] }) {
  const { ctx } = useApp();
  const can = useCan("contacts.write");
  const [editing, setEditing] = useState<string | null>(null);
  const open = items.find((r) => r.business_id === editing), missing = ctx.businesses.filter((b) => !items.some((r) => r.business_id === b.id));
  return (
    <Panel title="Business relationships">
      <ul className="grid gap-2.5 text-sm">{items.map((r) => { const b = ctx.businesses.find((x) => x.id === r.business_id); return (
        <li key={r.business_id} className="flex items-center gap-2"><span aria-hidden className="size-2.5 rounded-full" style={{ background: b?.color }} /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{b?.name ?? "Archived business"}</span><span className="text-xs text-muted-foreground">{RELATIONSHIP[r.relationship as keyof typeof RELATIONSHIP]}, email {CONSENT[r.email_consent as keyof typeof CONSENT].toLowerCase()}</span></span>
          {can && b && <Button size="sm" variant="ghost" onClick={() => setEditing(r.business_id)}>Edit</Button>}</li>); })}</ul>
      {items.length === 0 && <p className="text-sm text-muted-foreground">Not linked to a business yet. Only people with access to all businesses can see this contact.</p>}
      {can && missing.length > 0 && <Select className="mt-3" aria-label="Add business" value="" onChange={(e) => setEditing(e.target.value)} options={[{ value: "", label: "Add a business" }, ...missing.map((b) => ({ value: b.id, label: b.name }))]} />}
      <FormDialog title={ctx.businesses.find((b) => b.id === editing)?.name ?? "Relationship"} open={!!editing} onOpenChange={() => setEditing(null)}>
        <RecordForm success="Relationship saved" onDone={() => setEditing(null)} submit={(v: never) => A.saveRelationship({ ...(v as object), contact_id: contactId, business_id: editing! } as never)}
          defaults={{ relationship: open?.relationship ?? "prospect", email_consent: open?.email_consent ?? "unknown", consent_source: open?.consent_source ?? "" }}
          fields={[{ name: "relationship", label: "Relationship", type: "select", options: opts(RELATIONSHIP) }, { name: "email_consent", label: "Email consent", type: "select", options: opts(CONSENT) }, { name: "consent_source", label: "Consent source", hint: "For example: newsletter form, verbal on call", wide: true }]} />
        {open && <ActionButton variant="ghost" size="sm" className="justify-self-start text-destructive" confirm="Remove this contact from the business? Deals and history stay." run={() => A.removeRelationship({ contact_id: contactId, business_id: open.business_id })} onDone={() => setEditing(null)}>Remove from business</ActionButton>}
      </FormDialog>
    </Panel>
  );
}

export function StagePicker({ deal, stages }: { deal: { id: string; stage_id: string; status: string; project_status: string | null }; stages: { id: string; name: string; kind: string; color: string }[] }) {
  const can = useCan("deals.write");
  const [losing, setLosing] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const go = (stage_id: string, lost_reason?: string) => start(async () => { const r = await A.moveDeal({ id: deal.id, stage_id, lost_reason }); if (r.ok) toast.success("Stage updated"); else toast.error(r.error); });
  const at = stages.findIndex((s) => s.id === deal.stage_id);
  return (
    <div className="grid gap-3">
      <ol className="flex flex-wrap gap-1.5" aria-label="Stages">{stages.map((s, i) => (
        <li key={s.id}><button type="button" disabled={!can || pending || i === at} aria-current={i === at ? "step" : undefined} onClick={() => (s.kind === "lost" ? setLosing(s.id) : go(s.id))}
          className={cn("rounded-md border px-2.5 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring", i === at ? "border-primary bg-primary font-medium text-primary-foreground" : i < at && deal.status !== "lost" ? "bg-accent text-accent-foreground" : "bg-card hover:bg-muted")}>{s.name}</button></li>))}</ol>
      {deal.status === "won" && <label className="flex items-center gap-2 text-sm">Delivery status<Select className="w-44" disabled={!can} value={deal.project_status ?? "not_started"} onChange={async (e) => { const r = await A.setProjectStatus({ id: deal.id, status: e.target.value as "testing" }); if (!r.ok) toast.error(r.error); }} options={opts(PROJECT_STATUS)} /></label>}
      <FormDialog title="Why was this deal lost?" open={!!losing} onOpenChange={() => setLosing(null)}>
        <RecordForm fields={[{ name: "lost_reason", label: "Lost reason", required: true, wide: true, list: ["Price", "Timing", "No response", "Chose a competitor", "Not a fit"] }]} defaults={{ lost_reason: "" }} submitLabel="Mark as lost" success="Deal marked as lost" onDone={() => setLosing(null)} submit={(v: { lost_reason: string }) => A.moveDeal({ id: deal.id, stage_id: losing!, lost_reason: v.lost_reason })} />
      </FormDialog>
    </div>
  );
}

export function RelatedDeals({ deals }: { deals: { id: string; title: string; stage_name: string; stage_color: string; amount: string }[] }) {
  return <Panel title="Deals">{deals.length === 0 ? <p className="text-sm text-muted-foreground">No deals yet.</p> : <ul className="grid grid-cols-1 gap-2 text-sm">{deals.map((d) => <li key={d.id} className="flex items-center gap-2"><Link href={`/deals/${d.id}`} className={cn(linkClass, "min-w-0 flex-1 truncate")}>{d.title}</Link><Pill color={d.stage_color}>{d.stage_name}</Pill><span className="tabular-nums">{d.amount}</span></li>)}</ul>}</Panel>;
}
