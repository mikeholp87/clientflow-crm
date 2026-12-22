"use client";
import { Copy } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import * as A from "@/app/actions/automation";
import type { Result } from "@/server/action";
import Link from "@/components/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FLOW_TEMPLATES, STEPS, TRIGGERS, type Graph } from "@/lib/flow";
import { ago, date, money } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { RunRow, Startable, StepRow, Target, Version, WorkflowRow } from "@/server/automation/state";
import { useApp, useCan } from "./app-context";
import type { Sources } from "./flow-editor";
import { ActionButton, FormDialog, named, opts, RecordForm } from "./form";
import { Empty, Facts, linkClass, Page, Panel, Pill } from "./ui";

const FlowEditor = dynamic(() => import("./flow-editor"), { ssr: false, loading: () => <div className="h-[60dvh] animate-pulse rounded-lg border bg-muted" /> });
const STATUS = { draft: ["Draft", "#64748B"], active: ["Active", "#16A34A"], paused: ["Paused", "#D97706"] } as const;
export const RUN = { running: ["Running", "#2563EB"], waiting: ["Waiting", "#2563EB"], approval: ["Needs approval", "#D97706"], succeeded: ["Finished", "#16A34A"], failed: ["Failed", "#DC2626"], canceled: ["Stopped", "#64748B"] } as const;
const table = "w-full text-sm [&_td]:px-3 [&_td]:py-2.5 [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-medium [&_th]:whitespace-nowrap [&_thead]:border-b [&_thead]:text-muted-foreground [&_tbody]:divide-y";
const Box = ({ children }: { children: React.ReactNode }) => <div className="relative overflow-x-auto rounded-lg border bg-card">{children}</div>;
const base = (kind: string) => (kind === "sequence" ? "/sequences" : "/workflows");
const RunPill = ({ s }: { s: string }) => { const [l, c] = RUN[s as keyof typeof RUN]; return <Pill color={c}>{l}</Pill>; };
const copy = (label: string, v: string) => <div className="flex gap-2"><Input readOnly aria-label={label} value={v} /><Button aria-label={`Copy ${label}`} onClick={() => void navigator.clipboard.writeText(v).then(() => toast.success("Copied"))}><Copy /></Button></div>;

export function Workflows({ kind, items, children }: { kind: "workflow" | "sequence"; items: WorkflowRow[]; children?: React.ReactNode }) {
  const { ctx } = useApp(), can = useCan("workflows.write"), router = useRouter(), [open, setOpen] = useState(false), seq = kind === "sequence", noun = seq ? "sequence" : "workflow";
  const templates = Object.entries(FLOW_TEMPLATES).filter(([, t]) => t.kind === kind);
  return (
    <Page title={seq ? "Sequences" : "Workflows"} count={items.length} actions={can && <Button size="sm" onClick={() => setOpen(true)}>New {noun}</Button>}>
      <Box>{items.length === 0 ? <Empty title={`No ${noun}s yet`}>{seq ? "A sequence writes a few follow-up emails for one contact at a time. You approve each one, and it stops when the contact answers." : "A workflow does routine steps when something happens, such as adding tasks when a deal is won. Start from a template or an empty canvas."}</Empty> : <table className={table}>
        <thead><tr><th>Name</th><th>Status</th>{!seq && <th>Starts when</th>}<th>Business</th><th className="text-right">{seq ? "Enrolled" : "In progress"}</th><th className="text-right">Finished, 30 days</th><th className="text-right">Failed, 30 days</th><th>Last run</th></tr></thead>
        <tbody>{items.map((w) => <tr key={w.id}><td><Link className={linkClass} href={`${base(kind)}/${w.id}`}>{w.name}</Link>{w.limited_at && <p className="text-xs text-warning">Daily limit reached {ago(w.limited_at)}</p>}</td><td><Pill color={STATUS[w.status][1]}>{STATUS[w.status][0]}</Pill></td>{!seq && <td>{TRIGGERS[w.trigger ?? w.draft.trigger]?.label}</td>}<td>{ctx.businesses.find((b) => b.id === w.business_id)?.name ?? "All businesses"}</td>
          <td className="text-right tabular-nums">{w.waiting}</td><td className="text-right tabular-nums">{w.ok}</td><td className={cn("text-right tabular-nums", w.failed > 0 && "text-destructive")}>{w.failed}</td><td className="whitespace-nowrap">{w.last_run ? <Link className={linkClass} href={`/runs?workflow=${w.id}`}>{ago(w.last_run)}</Link> : "Never"}</td></tr>)}</tbody></table>}</Box>
      {children}
      <FormDialog title={`New ${noun}`} open={open} onOpenChange={setOpen}><RecordForm submitLabel="Create" onDone={(id) => router.push(`${base(kind)}/${id}`)} submit={(v: object) => A.createWorkflow({ kind, ...v } as never)} defaults={{ name: "", business_id: ctx.businessId ?? (ctx.orgWide ? "" : (ctx.businesses[0]?.id ?? "")), template: templates.length === 1 ? templates[0][0] : "" }}
        onChange={(v, set) => { const names = templates.map(([, t]) => t.name); if (v.template && (!v.name || names.includes(v.name))) set("name", FLOW_TEMPLATES[v.template].name); }}
        fields={(v) => [{ name: "template", label: "Start from", type: "select", wide: true, options: [{ value: "", label: "Empty canvas" }, ...templates.map(([value, t]) => ({ value, label: t.name }))], hint: FLOW_TEMPLATES[v.template]?.description }, { name: "name", label: "Name", required: true }, { name: "business_id", label: "Business", type: "select", options: named(ctx.businesses, ctx.orgWide ? "All businesses" : undefined) }]} /></FormDialog>
    </Page>
  );
}

export type EditorData = { sources: Pick<Sources, "mailbox" | "template" | "target" | "n8n" | "form">; deals: { id: string; name: string }[]; hook: Date | string | null };
export function WorkflowPage({ w, versions, data }: { w: WorkflowRow; versions: Version[]; data: EditorData }) {
  const { ctx, pipelines, lookups } = useApp(), can = useCan("workflows.write"), router = useRouter(), seq = w.kind === "sequence";
  const [draft, setDraft] = useState<Graph>(w.draft), [dirty, setDirty] = useState(false), [busy, start] = useTransition(), [open, setOpen] = useState<"test" | "settings" | "start" | null>(null), [secret, setSecret] = useState<{ url: string; secret: string } | null>(null);
  useEffect(() => { if (!dirty) return; const stop = (e: BeforeUnloadEvent) => e.preventDefault(); addEventListener("beforeunload", stop); return () => removeEventListener("beforeunload", stop); }, [dirty]);
  const sources: Sources = { ...data.sources, stage: pipelines.flatMap((p) => p.stages.map((s) => ({ value: s.id, label: `${p.name}: ${s.name}` }))), member: named(lookups.members), business: named(ctx.businesses) };
  const save = async () => { const r = await A.saveWorkflow({ id: w.id, name: w.name, description: w.description, daily_limit: w.daily_limit, draft }); if (r.ok) setDirty(false); return r; };
  const then = (fn: () => Promise<Result<unknown>>, done: string) => start(async () => { try { const s = dirty ? await save() : null; if (s && !s.ok) return void toast.error(s.error); const r = await fn(); if (r.ok) toast.success(done); else toast.error(r.error); } catch { toast.error("Could not reach the server. Your changes are still here."); } });
  const pick = [{ name: "contact_id", label: "Contact", type: "contact" as const }, { name: "company_id", label: "Company", type: "company" as const }, { name: "deal_id", label: "Deal", type: "select" as const, wide: true, options: named(data.deals, "No deal") }], blank = { contact_id: null, company_id: null, deal_id: "", payload: "" };
  return (
    <Page title={w.name} actions={<><Pill color={STATUS[w.status][1]}>{STATUS[w.status][0]}{w.version > 0 && `, version ${w.version}`}</Pill>
      {can && <><Button size="sm" variant="outline" onClick={() => setOpen("settings")}>Settings</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => start(async () => { if (dirty) { const r = await save(); if (!r.ok) return void toast.error(r.error); } setOpen("test"); })}>Test</Button>
        {w.version > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={() => then(() => A.setWorkflowActive({ id: w.id, active: w.status !== "active" }), w.status === "active" ? "Paused. Runs in progress wait." : "Active again")}>{w.status === "active" ? "Pause" : "Resume"}</Button>}
        {w.status === "active" && w.trigger === "manual" && <Button size="sm" variant="outline" onClick={() => setOpen("start")}>{seq ? "Add contact" : "Start"}</Button>}
        <Button size="sm" variant="outline" disabled={busy || !dirty} onClick={() => then(async () => ({ ok: true, data: null }), "Draft saved")}>Save draft</Button><Button size="sm" disabled={busy || (!dirty && !w.changed && w.version > 0)} onClick={() => then(() => A.publishWorkflow({ id: w.id }), "Published")}>Publish</Button></>}</>}>
      {w.description && <p className="max-w-3xl text-sm text-muted-foreground">{w.description}</p>}
      {(dirty || w.changed) && w.version > 0 && <p role="status" className="rounded-lg border bg-muted px-4 py-2 text-sm">You are editing a draft. Version {w.version} keeps running until you publish.</p>}
      <FlowEditor key={w.version} initial={draft} kind={w.kind} sources={sources} readOnly={!can} onChange={(g) => { setDraft(g); setDirty(true); }} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {draft.trigger === "webhook.received" && <Panel title="Address for incoming calls"><div className="grid gap-3 text-sm">{secret ? <><p>Send a JSON object with POST to this address, with the header Authorization: Bearer followed by the secret. Add an Idempotency-Key header if the same event can arrive twice. The secret is not shown again.</p>{copy("Webhook address", secret.url)}{copy("Webhook secret", secret.secret)}</>
          : <p className="text-muted-foreground">{!data.hook ? "No secret yet." : new Date(data.hook).getTime() > 0 ? `Last call ${ago(data.hook as Date)}.` : "Nothing received yet."}</p>}
          {can && !secret && <div><ActionButton size="sm" variant="outline" confirm={data.hook ? "Create a new secret? The current one stops working at once." : undefined} run={() => A.createHook({ id: w.id })} onDone={(s) => setSecret(s as { url: string; secret: string })}>{data.hook ? "Replace secret" : "Create secret"}</ActionButton></div>}</div></Panel>}
        <Panel title="Versions">{versions.length === 0 ? <p className="text-sm text-muted-foreground">Nothing published yet.</p> : <ul className="divide-y text-sm">{versions.map((v) => <li key={v.version} className="flex items-center gap-3 py-2"><span className="font-medium">Version {v.version}</span><span className="flex-1 text-muted-foreground">{date(v.created_at, ctx.timezone, true)}{v.by && ` by ${v.by}`}</span>{can && <ActionButton size="sm" variant="ghost" confirm={`Copy version ${v.version} into the draft? The current draft is replaced. Nothing changes for running work until you publish.`} success="Copied into the draft" run={() => A.restoreVersion({ id: w.id, version: v.version })} onDone={() => location.reload()}>Restore</ActionButton>}</li>)}</ul>}</Panel>
        <Panel title="Runs"><div className="grid gap-3 text-sm"><Facts items={[["In progress", String(w.waiting)], ["Finished, 30 days", String(w.ok)], ["Failed, 30 days", String(w.failed)], ["Runs per day", `At most ${w.daily_limit}`], ...(w.next_run_at ? [["Next run", date(w.next_run_at, ctx.timezone, true)] as [string, string]] : []), ["Runs as", w.publisher]]} /><Link className={linkClass} href={`/runs?workflow=${w.id}`}>Open the log</Link></div></Panel>
      </div>
      <FormDialog title="Settings" open={open === "settings"} onOpenChange={() => setOpen(null)}><div className="grid gap-4"><RecordForm success="Saved" onDone={() => { setDirty(false); setOpen(null); }} submit={(v: object) => A.saveWorkflow({ id: w.id, draft, ...v } as never)} defaults={{ name: w.name, description: w.description, daily_limit: w.daily_limit }} fields={[{ name: "name", label: "Name", required: true }, { name: "daily_limit", label: "Most runs per day", type: "number", hint: "Stops a mistake from running away." }, { name: "description", label: "Description", type: "textarea" }]} />
        <div className="border-t pt-4"><ActionButton size="sm" variant="destructive" confirm="Delete this with its versions and log? Work in progress stops. This cannot be undone." run={() => A.deleteWorkflow({ id: w.id })} onDone={() => router.push(base(w.kind))}>Delete</ActionButton></div></div></FormDialog>
      <FormDialog title="Test the draft" open={open === "test"} onOpenChange={() => setOpen(null)}><p className="text-sm text-muted-foreground">Follows the path for a real record and shows what each step would do. Nothing is saved, sent or called.</p><RecordForm submitLabel="Run test" onDone={(id) => router.push(`/runs/${id}`)} submit={(v: object) => A.testWorkflow({ id: w.id, ...v } as never)} defaults={blank} fields={[...pick, ...(draft.trigger === "webhook.received" ? [{ name: "payload", label: "Test data (JSON)", type: "textarea" as const, placeholder: '{"name": "Ana Example", "email": "ana@example.com"}' }] : [])]} /></FormDialog>
      <FormDialog title={seq ? "Add contact" : "Start now"} open={open === "start"} onOpenChange={() => setOpen(null)}><RecordForm submitLabel={seq ? "Add" : "Start"} success={seq ? "Added" : "Started"} onDone={() => setOpen(null)} submit={(v: object) => A.startWorkflow({ id: w.id, ...v } as never)} defaults={blank} fields={seq ? [{ ...pick[0], wide: true }] : pick} /></FormDialog>
    </Page>
  );
}
/** Starts a published workflow or sequence for the record being viewed. */
export function StartButton({ record, items }: { record: { contact_id?: string; company_id?: string; deal_id?: string }; items: Startable[] }) {
  const [open, setOpen] = useState(false);
  return <><Button size="sm" variant="outline" onClick={() => setOpen(true)}>Automate</Button><FormDialog title="Start for this record" open={open} onOpenChange={setOpen}><RecordForm submitLabel="Start" success="Started" onDone={() => setOpen(false)} submit={(v: { id: string }) => A.startWorkflow({ ...record, id: v.id } as never)} defaults={{ id: items[0].id }} fields={[{ name: "id", label: "Workflow or sequence", type: "select", wide: true, options: items.map((i) => ({ value: i.id, label: `${i.name} (${i.kind})` })) }]} /></FormDialog></>;
}

const target = (r: RunRow) => (r.deal_id ? <Link className={linkClass} href={`/deals/${r.deal_id}`}>{r.deal}</Link> : r.contact_id ? <Link className={linkClass} href={`/contacts/${r.contact_id}`}>{r.contact}</Link> : r.company_id ? <Link className={linkClass} href={`/companies/${r.company_id}`}>{r.company}</Link> : "None");
function RunButtons({ r }: { r: RunRow }) {
  if (!useCan("workflows.write") || r.test) return null;
  const go = (what: "cancel" | "retry" | "approve" | "reject", label: string, confirm?: string) => <ActionButton size="sm" variant={what === "approve" ? "default" : "outline"} confirm={confirm} run={() => A.steerRun({ id: r.id, do: what })}>{label}</ActionButton>;
  return <>{r.status === "approval" && !r.wait_for && <>{go("approve", "Approve")}{go("reject", "Reject", "Reject this? The run ends here.")}</>}{r.status === "failed" && go("retry", "Try again", "Run the failed step again? If it called another system, check there first that it did not already happen.")}{["running", "waiting", "approval"].includes(r.status) && go("cancel", "Stop", "Stop this run? An email that is waiting for approval is canceled.")}</>;
}
export function Runs({ items }: { items: RunRow[] }) {
  const { ctx } = useApp();
  return <Box>{items.length === 0 ? <Empty title="No runs here" /> : <table className={table}><thead><tr><th>Started</th><th>Workflow</th><th>For</th><th>Status</th><th>Detail</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{items.map((r) => <tr key={r.id}><td className="whitespace-nowrap"><Link className={linkClass} href={`/runs/${r.id}`}>{date(r.created_at, ctx.timezone, true)}</Link></td><td><Link className={linkClass} href={`${base(r.kind)}/${r.workflow_id}`}>{r.workflow}</Link></td><td>{target(r)}</td><td><RunPill s={r.status} /></td><td className="max-w-md text-muted-foreground">{r.error ?? (r.wait_for && r.status === "approval" ? "Approve the email in the inbox" : r.resume_at ? `Continues ${date(r.resume_at, ctx.timezone, true)}` : "")}</td><td className="text-right whitespace-nowrap"><RunButtons r={r} /></td></tr>)}</tbody></table>}</Box>;
}
const KEY: Record<string, string> = { would: "Would do", thread_id: "Conversation", written_by: "Written by", until: "Until", answer: "Answer", value: "Value read", tasks: "Tasks", reason: "Reason", question: "Question", tag: "Tag", score: "Score", read_by: "Read by", budget: "Budget", deliverables: "Deliverables", brand: "Brand", recommendations: "Recommendations", skipped: "Skipped", contact: "Contact", title: "Title" };
const LINKS: Record<string, string> = { thread_id: "/inbox?view=all&thread=", deal_id: "/deals/", proposal_id: "/proposals/", invoice_id: "/invoices/", sponsorship_id: "/sponsorships/", assessment_id: "/audits/" };
export function RunDetail({ r, steps }: { r: RunRow; steps: StepRow[] }) {
  const { ctx } = useApp();
  const show = (k: string, v: unknown): React.ReactNode => (LINKS[k] && typeof v === "string" ? <Link className={linkClass} href={LINKS[k] + v}>Open</Link> : Array.isArray(v) ? v.join(", ") : k === "until" ? date(v as string, ctx.timezone, true) : v === null || v === "" ? null : <span className="whitespace-pre-wrap">{String(v)}</span>);
  const name = (k: string) => KEY[k] ?? (LINKS[k] ? k.replace("_id", "").replace(/^./, (c) => c.toUpperCase()) : k);
  return (
    <Page title={r.workflow} actions={<><RunPill s={r.status} />{r.test && <Pill>Test, nothing was changed</Pill>}<RunButtons r={r} /></>}>
      {r.error && <p role="alert" className={cn("rounded-lg border px-4 py-2 text-sm", r.status === "failed" ? "border-destructive/40 bg-destructive/10 text-destructive" : "bg-muted")}>{r.error}</p>}
      {r.status === "approval" && r.wait_for && <p className="rounded-lg border bg-muted px-4 py-2 text-sm">Waiting for someone to approve the email in the <Link className={linkClass} href={r.data.thread_id ? `/inbox?view=drafts&thread=${r.data.thread_id}` : "/inbox?view=drafts"}>inbox</Link>.</p>}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Panel title="Steps">{steps.length === 0 ? <p className="text-sm text-muted-foreground">No step has run yet.</p> : <ol className="grid gap-4">{steps.map((s) => <li key={s.node_id} className="grid gap-2 border-l-2 pl-4" style={{ borderColor: s.status === "failed" ? "#DC2626" : s.status === "running" ? "#2563EB" : "var(--border)" }}><div className="flex flex-wrap items-center gap-2 text-sm"><span className="font-medium">{STEPS[s.type]?.label ?? s.type}</span><span className="text-muted-foreground">{{ running: "Waiting", done: "Done", skipped: "Not carried out", failed: "Failed" }[s.status]}, {date(s.finished_at ?? s.created_at, ctx.timezone, true)}</span></div>{s.error && <p className="text-sm text-destructive">{s.error}</p>}{Object.keys(s.output).length > 0 && <Facts items={Object.entries(s.output).filter(([k]) => !/_by$/.test(k) || KEY[k]).map(([k, v]) => [name(k), show(k, v)])} />}</li>)}</ol>}</Panel>
        <Panel title="Run" className="self-start"><Facts items={[["Workflow", <Link key="w" className={linkClass} href={`${base(r.kind)}/${r.workflow_id}`}>{r.workflow}</Link>], ["Version", r.test ? "Draft" : String(r.version)], ["Started by", TRIGGERS[r.event]?.label ?? r.event], ["For", target(r)], ["Started", date(r.created_at, ctx.timezone, true)], ["Finished", r.finished_at && date(r.finished_at, ctx.timezone, true)]]} /></Panel>
      </div>
    </Page>
  );
}

export type Job = { id: string; kind: string; status: string; run_at: Date; attempts: number; max_attempts: number; last_error: string | null; created_at: Date; finished_at: Date | null };
const JOB: Record<string, string> = { "workflow.run": "Workflow step", "import.run": "Contact import", "import.rollback": "Undo import", "email.send": "Send email", "mailbox.sync": "Sync mailbox", "research.run": "Lead research", "assessment.run": "Website assessment", "assessment.schedule": "Repeated assessment", "scores.run": "Score leads", "subscription.invoice": "Subscription invoice" };
export function Jobs({ items, seen, alive }: { items: Job[]; seen: Date | null; alive: boolean }) {
  const { ctx } = useApp(), can = useCan("settings.manage");
  return <><p role="status" className={cn("rounded-lg border px-4 py-2 text-sm", alive ? "bg-card" : "border-warning/50 bg-warning/10")}>{alive ? "The background worker is running." : `The background worker is not running${seen ? `. It was last seen ${ago(seen)}` : ""}. Scheduled work waits until it starts.`}</p>
    <Box>{items.length === 0 ? <Empty title="No jobs here" /> : <table className={table}><thead><tr><th>Job</th><th>Status</th><th>Due</th><th>Finished</th><th className="text-right">Tries</th><th>Problem</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{items.map((j) => <tr key={j.id}><td>{JOB[j.kind] ?? j.kind}</td><td><Pill color={{ queued: "#D97706", running: "#2563EB", succeeded: "#16A34A", failed: "#DC2626", canceled: "#64748B" }[j.status]}>{{ queued: "Scheduled", running: "Running", succeeded: "Done", failed: "Failed", canceled: "Canceled" }[j.status]}</Pill></td><td className="whitespace-nowrap">{date(j.run_at, ctx.timezone, true)}</td><td className="whitespace-nowrap">{date(j.finished_at, ctx.timezone, true)}</td><td className="text-right tabular-nums">{j.attempts} of {j.max_attempts}</td><td className="max-w-md text-muted-foreground">{j.last_error}</td><td className="text-right">{can && j.status === "failed" && <ActionButton size="sm" variant="outline" success="Queued again" run={() => A.retryJob({ id: j.id })}>Try again</ActionButton>}</td></tr>)}</tbody></table>}</Box></>;
}

export function Webhooks({ targets, hooks }: { targets: Target[]; hooks: { id: string; name: string; status: "draft" | "active" | "paused"; at: Date | string | null }[] }) {
  const { ctx } = useApp(), can = useCan("settings.manage"), [open, setOpen] = useState(false), [secret, setSecret] = useState("");
  return (
    <Page title="Webhooks" actions={can && <Button size="sm" onClick={() => setOpen(true)}>Approve an address</Button>}>
      {secret && <Panel title="Signing secret"><div className="grid gap-2 text-sm"><p>Save it now. It is not shown again. Each call carries x-automojic-timestamp, and x-automojic-signature with sha256= and the HMAC of the timestamp, a dot and the body.</p>{copy("Signing secret", secret)}</div></Panel>}
      <Panel title="Outgoing addresses"><p className="mb-3 text-sm text-muted-foreground">Workflows can only call addresses approved here.</p>{targets.length === 0 ? <Empty title="No addresses yet">For n8n, add a Webhook node there and approve its production address here.</Empty> : <ul className="divide-y text-sm">{targets.map((t) => <li key={t.id} className="flex flex-wrap items-center gap-3 py-2.5"><div className="min-w-0 flex-1"><p className="font-medium">{t.name}</p><p className="break-all text-muted-foreground">{t.url}</p>{t.last_error && <p className="text-destructive">{t.last_error}</p>}</div><Pill>{t.kind === "n8n" ? "n8n" : "Webhook"}</Pill><span className="text-muted-foreground">{ctx.businesses.find((b) => b.id === t.business_id)?.name ?? "All businesses"}, {t.last_ok_at ? `last answered ${ago(t.last_ok_at)}` : "never answered yet"}</span>{can && <><ActionButton size="sm" variant="outline" success="It answered" run={() => A.testTarget({ id: t.id })}>Send test</ActionButton><ActionButton size="sm" variant="ghost" confirm="Remove this address? Workflows that call it will fail at that step." run={() => A.deleteTarget({ id: t.id })}>Remove</ActionButton></>}</li>)}</ul>}</Panel>
      <Panel title="Incoming">{hooks.length === 0 ? <p className="text-sm text-muted-foreground">Create a workflow that starts with Webhook received. Its address and secret are on its page.</p> : <ul className="divide-y text-sm">{hooks.map((h) => <li key={h.id} className="flex items-center gap-3 py-2.5"><Link className={cn(linkClass, "flex-1")} href={`/workflows/${h.id}`}>{h.name}</Link><Pill color={STATUS[h.status][1]}>{STATUS[h.status][0]}</Pill><span className="text-muted-foreground">{!h.at ? "No secret yet" : new Date(h.at).getTime() > 0 ? `Last call ${ago(h.at as Date)}` : "Nothing received yet"}</span></li>)}</ul>}</Panel>
      <FormDialog title="Approve an address" open={open} onOpenChange={setOpen}><RecordForm onDone={(k) => { setSecret(k as string); setOpen(false); }} submit={(v: never) => A.createTarget(v)} defaults={{ kind: "webhook", name: "", url: "", business_id: ctx.businessId ?? "" }} fields={[{ name: "name", label: "Name", required: true }, { name: "kind", label: "Kind", type: "select", options: opts({ webhook: "Webhook", n8n: "n8n" }) }, { name: "url", label: "Address", required: true, wide: true, placeholder: "https://" }, { name: "business_id", label: "Business", type: "select", options: named(ctx.businesses, "All businesses") }]} /></FormDialog>
    </Page>
  );
}
export function Suppressions({ items }: { items: { email: string; reason: string; created_at: Date }[] }) {
  const can = useCan("email.write"), [email, setEmail] = useState(""), [pending, start] = useTransition();
  return <Panel title="Do-not-email list"><div className="grid gap-3 text-sm"><p className="text-muted-foreground">No business in this workspace can send to these addresses. Someone who unsubscribes from one business is recorded on their contact instead.</p>
    {can && <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await A.suppress({ email }); if (r.ok) setEmail(""); else toast.error(r.error); }); }}><Input type="email" required aria-label="Email address to block" placeholder="name@company.example" className="w-72" value={email} onChange={(e) => setEmail(e.target.value)} /><Button type="submit" size="sm" variant="outline" disabled={pending}>Add</Button></form>}
    {items.length > 0 && <ul className="divide-y">{items.map((s) => <li key={s.email} className="flex items-center gap-3 py-2"><span className="flex-1 break-all">{s.email}</span><span className="text-muted-foreground">{{ bounced: "Bounced", unsubscribed: "Unsubscribed", complaint: "Complained", manual: "Added by hand" }[s.reason]} {ago(s.created_at)}</span>{can && <ActionButton size="sm" variant="ghost" confirm="Allow email to this address again? Only do this when the person asked for it or the address was fixed." run={() => A.unsuppress({ email: s.email })}>Remove</ActionButton>}</li>)}</ul>}</div></Panel>;
}

export type ChatMessage = { id: string; role: "user" | "assistant"; body: string; refs: { href: string; label: string }[]; created_at: Date };
export type ChatAction = { id: string; kind: string; summary: string; status: "proposed" | "done" | "dismissed"; href: string | null };
export type Usage = { feature: string; model: string; calls: number; failed: number; input: number; output: number; cost: number | null };
/** Only links the server recorded as coming from a tool result become clickable. */
function Answer({ m }: { m: ChatMessage }) {
  const ok = new Set(m.refs.map((r) => r.href));
  return <>{m.body.split(/(\[[^\]]{1,200}\]\([^)\s]*\))/g).map((p, k) => { const x = /^\[([^\]]+)\]\(([^)\s]*)\)$/.exec(p); return x ? ok.has(x[2]) ? <Link key={k} className={linkClass} href={x[2]}>{x[1]}</Link> : x[1] : p.replace(/\*\*/g, ""); })}</>;
}
const IDEAS = ["Which leads should I follow up with today?", "Which open deals have been quiet for 14 days?", "Show my overdue invoices.", "What is my recurring revenue?", "Summarize this week's sales activity."];
const KINDS: Record<string, string> = { propose_task: "Create task", propose_note: "Add note", propose_email: "Create email draft", propose_deal_move: "Move deal", propose_proposal: "Create proposal draft" };
export function Assistant({ on, conversations, current, messages, actions, about }: { on: boolean; conversations: { id: string; title: string }[]; current: string | null; messages: ChatMessage[]; actions: ChatAction[]; about: { type: "contact" | "company" | "deal"; id: string; name: string } | null }) {
  const router = useRouter(), admin = useCan("settings.manage"), [text, setText] = useState(""), [sent, setSent] = useState(""), [error, setError] = useState(""), [pending, start] = useTransition(), end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [messages.length, pending]);
  const send = (t: string) => start(async () => {
    setError(""); setSent(t); setText("");
    try { const r = await A.sendChat({ conversation_id: current, text: t, about: about && { type: about.type, id: about.id } }); if (r.ok) { if (r.data !== current) router.replace(`/assistant?c=${r.data}`); } else { setError(r.error); setText(t); } }
    catch { setError("Could not reach the server. Try again."); setText(t); }
  });
  return (
    <Page title="Assistant" actions={<><Button size="sm" variant="outline" nativeButton={false} render={<Link href="/assistant/usage" />}>Usage</Button><Button size="sm" variant="outline" nativeButton={false} render={<Link href="/assistant" />}>New conversation</Button></>}>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <nav aria-label="Conversations" className="self-start rounded-lg border bg-card max-lg:order-2">{conversations.length === 0 ? <p className="p-4 text-sm text-muted-foreground">Your conversations appear here. Only you can see them.</p> : <ul className="divide-y text-sm">{conversations.map((c) => <li key={c.id} className={cn("flex items-center", c.id === current && "bg-accent")}><Link href={`/assistant?c=${c.id}`} aria-current={c.id === current ? "true" : undefined} className="min-w-0 flex-1 truncate px-4 py-2.5 hover:underline">{c.title}</Link><ActionButton size="sm" variant="ghost" aria-label={`Delete ${c.title}`} confirm="Delete this conversation? Actions you confirmed stay in the audit log." run={() => A.deleteConversation({ id: c.id })} onDone={() => c.id === current && router.replace("/assistant")}>Delete</ActionButton></li>)}</ul>}</nav>
        <section className="grid content-start gap-4">
          {!on && <p className="rounded-lg border bg-muted px-4 py-3 text-sm">The assistant is off because AI is not set up for this workspace. {admin ? <Link className={linkClass} href="/integrations">Add an Anthropic key and turn AI on</Link> : "Ask an administrator to turn it on."}</p>}
          {on && messages.length === 0 && !pending && <div className="grid gap-3 text-sm"><p className="text-muted-foreground">Ask about your contacts, deals, invoices and meetings. It sees only what you may see, and it asks before it changes anything.</p><div className="flex flex-wrap gap-2">{(about ? [`Summarize my communication with ${about.name}.`, "What should I do next here?"] : IDEAS).map((q) => <Button key={q} size="sm" variant="outline" className="h-auto whitespace-normal py-1.5 text-left" onClick={() => send(q)}>{q}</Button>)}</div></div>}
          <div aria-live="polite" className="grid gap-4 text-sm">{messages.map((m) => <article key={m.id} className={cn("max-w-prose leading-relaxed break-words whitespace-pre-wrap", m.role === "user" && "justify-self-end rounded-lg bg-accent px-4 py-2 text-accent-foreground")}><span className="sr-only">{m.role === "user" ? "You: " : "Assistant: "}</span>{m.role === "user" ? m.body : <Answer m={m} />}</article>)}
            {pending && <><article className="max-w-prose justify-self-end rounded-lg bg-accent px-4 py-2 whitespace-pre-wrap text-accent-foreground">{sent}</article><p className="text-muted-foreground">Looking through your records. This can take a minute.</p></>}</div>
          {actions.length > 0 && <ul aria-label="Prepared actions" className="grid gap-2">{actions.map((a) => <li key={a.id} className="flex flex-wrap items-start gap-3 rounded-lg border bg-card p-3 text-sm"><div className="min-w-0 flex-1"><p className="font-medium">{KINDS[a.kind] ?? a.kind}</p><p className="break-words whitespace-pre-wrap text-muted-foreground">{a.summary}</p></div>{a.status === "proposed" ? <><ActionButton size="sm" success="Done" run={() => A.decideAction({ id: a.id, yes: true })}>Confirm</ActionButton><ActionButton size="sm" variant="ghost" run={() => A.decideAction({ id: a.id, yes: false })}>Dismiss</ActionButton></> : a.status === "done" ? a.href ? <Link className={linkClass} href={a.href}>Done, open it</Link> : <span>Done</span> : <span className="text-muted-foreground">Dismissed</span>}</li>)}</ul>}
          {error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
          {on && <form className="grid gap-2" onSubmit={(e) => { e.preventDefault(); if (text.trim()) send(text.trim()); }}>{about && <p className="text-xs text-muted-foreground">About {about.name}</p>}<Textarea aria-label="Message" rows={3} maxLength={8000} value={text} placeholder="Ask a question or describe what to prepare" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) e.currentTarget.form?.requestSubmit(); }} /><div className="flex justify-end"><Button type="submit" disabled={pending || !text.trim()}>{pending ? "Working" : "Send"}</Button></div></form>}
          <div ref={end} />
        </section>
      </div>
    </Page>
  );
}
const FEATURE: Record<string, string> = { "ticket.reply": "Support reply drafts", assistant: "Assistant", workflow: "Workflow analysis", "sponsorship.extract": "Reading sponsorship emails" };
export function UsageTable({ items }: { items: Usage[] }) {
  return <Box>{items.length === 0 ? <Empty title="No AI requests this month" /> : <table className={table}><thead><tr><th>Used for</th><th>Model</th><th className="text-right">Requests</th><th className="text-right">Not completed</th><th className="text-right">Tokens in</th><th className="text-right">Tokens out</th><th className="text-right">Estimated cost</th></tr></thead><tbody>{items.map((u, k) => <tr key={k} className="tabular-nums"><td>{FEATURE[u.feature] ?? u.feature.replace(/[._]/g, " ").replace(/^./, (c) => c.toUpperCase())}</td><td>{u.model}</td><td className="text-right">{u.calls}</td><td className="text-right">{u.failed}</td><td className="text-right">{u.input.toLocaleString("en-US")}</td><td className="text-right">{u.output.toLocaleString("en-US")}</td><td className="text-right">{u.cost === null ? "Unknown" : u.cost > 0 && u.cost < 10_000 ? "Under $0.01" : money(Math.round(u.cost / 10_000), "USD")}</td></tr>)}</tbody></table>}</Box>;
}
