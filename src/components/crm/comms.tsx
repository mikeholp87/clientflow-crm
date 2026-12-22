"use client";
import { Copy, Mail } from "lucide-react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import * as A from "@/app/actions/comms";
import { setMailboxLimit } from "@/app/actions/automation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Mailbox, Message, Template, ThreadRow } from "@/server/comms/email";
import type { Meeting } from "@/server/comms/meetings";
import { TEMPLATE_CATEGORIES } from "@/lib/constants";
import { ago, date, toLocal } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useApp, useCan } from "./app-context";
import { ActionButton, FormDialog, named, RecordForm, Select } from "./form";
import { Empty, linkClass, Page, Panel, Pill, Tabs } from "./ui";
import { MakeTicket, TicketSwitch } from "./service";

type Box = Pick<Mailbox, "id" | "address" | "business_id">;
const STATUS: Record<string, string> = { draft: "Draft", queued: "Approved, waiting to send", sending: "Sending", sent: "Sent", failed: "Not sent", canceled: "Canceled", received: "Received" };
const PLACEHOLDERS = "{{first_name}}, {{last_name}}, {{company}}, {{website}}, {{industry}}, {{service}}, {{deal_value}}, {{audit_summary}}, {{sender_name}}, {{business}}, {{signature}}, {{booking_link}}. Anything unknown stays visible and blocks approval.";

/** Saves a draft. Sending always takes a separate approval. */
export function Composer({ contact, thread, mailboxes, templates, message, onDone }: { contact: string; thread?: string; mailboxes: Box[]; templates: Template[]; message?: Message; onDone: (threadId?: string) => void }) {
  const { ctx } = useApp();
  const [box, setBox] = useState(mailboxes[0]?.id ?? "");
  const [v, setV] = useState({ subject: message?.subject ?? "", body: message?.body ?? "", send_after: message?.send_after ? toLocal(message.send_after, ctx.timezone) : "", cancel_on_reply: message?.cancel_on_reply ?? false });
  const [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const business = mailboxes.find((m) => m.id === box)?.business_id;
  const save = async () => { setBusy(true); const r = message ? await A.updateDraft({ id: message.id, ...v }) : await A.saveDraft({ contact_id: contact, mailbox_id: box, thread_id: thread, ...v }); setBusy(false); if (!r.ok) return setError(r.error); toast.success("Draft saved"); onDone((r.data as { thread_id: string } | undefined)?.thread_id); };
  if (!mailboxes.length) return <p className="text-sm">No mailbox is connected. <Link className="text-primary hover:underline" href="/integrations">Connect one</Link> first.</p>;
  return (
    <form className="grid gap-3 text-sm" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {!message && <div className="flex flex-wrap gap-2">{!thread && <Select aria-label="From" className="w-auto" value={box} onChange={(e) => setBox(e.target.value)} options={mailboxes.map((m) => ({ value: m.id, label: `From ${m.address}` }))} />}
        <Select aria-label="Template" className="w-auto" value="" onChange={(e) => { const t = templates.find((x) => x.id === e.target.value); if (t) setV({ ...v, subject: thread && v.subject ? v.subject : t.subject, body: t.body }); }} options={[{ value: "", label: "Use a template" }, ...named(templates.filter((t) => !t.business_id || t.business_id === business))]} /></div>}
      <Input aria-label="Subject" placeholder="Subject" maxLength={300} value={v.subject} onChange={(e) => setV({ ...v, subject: e.target.value })} />
      <Textarea aria-label="Message" rows={9} value={v.body} onChange={(e) => setV({ ...v, body: e.target.value })} />
      <p className="text-xs text-muted-foreground">Filled in when the draft is created: {PLACEHOLDERS}</p>
      <div className="flex flex-wrap items-center gap-3"><label className="flex items-center gap-2">Send after<Input type="datetime-local" className="w-52" value={v.send_after} onChange={(e) => setV({ ...v, send_after: e.target.value })} /></label><label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-primary" checked={v.cancel_on_reply} onChange={(e) => setV({ ...v, cancel_on_reply: e.target.checked })} />Cancel if they reply first</label></div>
      {error && <p role="alert" className="text-destructive">{error}</p>}
      <div className="flex justify-end"><Button type="submit" disabled={busy}>Save draft</Button></div>
    </form>
  );
}
export function EmailContact({ contact, mailboxes, templates }: { contact: string; mailboxes: Box[]; templates: Template[] }) {
  const [open, setOpen] = useState(false), router = useRouter();
  if (!useCan("email.write")) return null;
  return <><Button variant="outline" size="sm" onClick={() => setOpen(true)}><Mail />Write email</Button><FormDialog title="New email" open={open} onOpenChange={setOpen}><Composer contact={contact} mailboxes={mailboxes} templates={templates} onDone={(t) => { setOpen(false); if (t) router.push(`/inbox?view=drafts&thread=${t}`); }} /></FormDialog></>;
}

const VIEWS = { inbox: "Needs a reply", drafts: "Drafts", scheduled: "Waiting to send", all: "All", closed: "Closed" };
export function Inbox({ threads, view, thread, messages, mailboxes, templates }: { threads: ThreadRow[]; view: string; thread: ThreadRow | null; messages: Message[]; mailboxes: Box[]; templates: Template[] }) {
  const { ctx } = useApp(), can = useCan("email.write");
  const [edit, setEdit] = useState(""), [replying, setReplying] = useState(false);
  const box = mailboxes.filter((m) => m.id === thread?.mailbox_id);
  return (
    <Page title="Unified inbox">
      <Tabs items={Object.entries(VIEWS).map(([k, label]) => ({ label, href: `/inbox?view=${k}`, active: k === view }))} />
      <div className="grid items-start gap-4 lg:grid-cols-[22rem_minmax(0,1fr)]">
        <div className="rounded-lg border bg-card">{threads.length === 0 ? <Empty title="Nothing here">{mailboxes.length ? "Messages from people in your contacts appear here." : <Link className="text-primary hover:underline" href="/integrations">Connect a mailbox</Link>}</Empty> : <ul className="divide-y text-sm">{threads.map((t) => <li key={t.id}><Link href={`/inbox?view=${view}&thread=${t.id}`} aria-current={t.id === thread?.id ? "true" : undefined} className={cn("grid gap-0.5 px-4 py-2.5 hover:bg-muted", t.id === thread?.id && "bg-accent")}>
          <span className="flex justify-between gap-2"><span className="truncate font-medium">{t.contact_name}</span><span className="shrink-0 text-xs text-muted-foreground" suppressHydrationWarning>{t.last_message_at ? ago(t.last_message_at) : "Draft"}</span></span><span className="truncate text-muted-foreground">{t.subject || "No subject"}</span></Link></li>)}</ul>}</div>
        {thread ? <Panel title={thread.subject || "No subject"} actions={can && <span className="flex gap-2"><MakeTicket thread={thread.id} /><ActionButton size="sm" variant="outline" run={() => A.setThreadStatus({ id: thread.id, status: thread.status === "open" ? "closed" : "open" })}>{thread.status === "open" ? "Close" : "Reopen"}</ActionButton></span>}>
          <div className="grid gap-4 text-sm"><Link className={linkClass} href={`/contacts/${thread.contact_id}`}>{thread.contact_name}</Link>
            {messages.map((m) => <article key={m.id} className={cn("grid gap-2 rounded-lg border p-3", m.direction === "out" && "bg-muted/40")}>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><span>{m.from_address} to {m.to_address}</span><Pill>{STATUS[m.status]}</Pill>{m.send_after && ["draft", "queued"].includes(m.status) && <span>after {date(m.send_after, ctx.timezone, true)}</span>}{m.cancel_on_reply && m.status !== "sent" && <span>cancels on reply</span>}<span className="ml-auto">{date(m.sent_at ?? m.created_at, ctx.timezone, true)}</span></div>
              {edit === m.id ? <Composer contact={thread.contact_id} thread={thread.id} mailboxes={box} templates={[]} message={m} onDone={() => setEdit("")} /> : <><p className="font-medium">{m.subject}</p><p className="break-words whitespace-pre-wrap">{m.body}</p></>}
              {m.error && <p className={m.status === "failed" ? "text-destructive" : "text-muted-foreground"}>{m.error}</p>}
              {can && edit !== m.id && <div className="flex flex-wrap gap-2">{m.status === "draft" && <><ActionButton size="sm" confirm={`Send "${m.subject}" to ${m.to_address}${m.send_after ? ` after ${date(m.send_after, ctx.timezone, true)}` : " now"}?`} success="Approved" run={() => A.approveEmail({ id: m.id })}>Approve and send</ActionButton><Button size="sm" variant="outline" onClick={() => setEdit(m.id)}>Edit</Button><ActionButton size="sm" variant="ghost" confirm="Delete this draft?" run={() => A.deleteDraft({ id: m.id })}>Delete</ActionButton></>}
                {["queued", "failed", "canceled"].includes(m.status) && <ActionButton size="sm" variant="outline" run={() => A.reopenEmail({ id: m.id })}>{m.status === "queued" ? "Stop and edit" : "Move back to drafts"}</ActionButton>}</div>}
            </article>)}
            {can && (replying ? <Composer contact={thread.contact_id} thread={thread.id} mailboxes={box} templates={templates} onDone={() => setReplying(false)} /> : <div><Button size="sm" variant="outline" disabled={!box.length} onClick={() => setReplying(true)}>Write a reply</Button></div>)}
          </div></Panel> : <div className="rounded-lg border bg-card"><Empty title="Choose a conversation" /></div>}
      </div>
    </Page>
  );
}

function DailyLimit({ id, value }: { id: string; value: number }) {
  const [v, setV] = useState(String(value));
  return <label className="flex items-center gap-1.5 text-muted-foreground">Sends per day<Input type="number" min={1} max={2000} className="w-20" value={v} onChange={(e) => setV(e.target.value)} onBlur={async () => { if (v === String(value)) return; const r = await setMailboxLimit({ id, daily_limit: v }); if (r.ok) toast.success("Limit saved"); else { setV(String(value)); toast.error(r.error); } }} /></label>;
}
export function Templates({ items }: { items: Template[] }) {
  const { ctx } = useApp(), can = useCan("email.write");
  const [edit, setEdit] = useState<Template | "new" | null>(null), t = edit && edit !== "new" ? edit : null;
  return (
    <Page title="Email templates" count={items.length} actions={can && <Button size="sm" onClick={() => setEdit("new")}>New template</Button>}>
      <Panel>{items.length === 0 ? <Empty title="No templates yet" /> : <ul className="divide-y text-sm">{items.map((x) => <li key={x.id} className="flex items-center gap-3 py-2.5"><div className="min-w-0 flex-1"><p className="font-medium">{x.name}</p><p className="truncate text-muted-foreground">{x.subject}</p></div>{x.category && <Pill>{x.category}</Pill>}<span className="text-muted-foreground">{ctx.businesses.find((b) => b.id === x.business_id)?.name ?? "All businesses"}</span>{can && <><Button size="sm" variant="outline" onClick={() => setEdit(x)}>Edit</Button><ActionButton size="sm" variant="ghost" confirm="Archive this template?" run={() => A.archiveTemplate({ id: x.id })}>Archive</ActionButton></>}</li>)}</ul>}</Panel>
      <FormDialog title={t ? "Edit template" : "New template"} open={!!edit} onOpenChange={() => setEdit(null)}><RecordForm success="Template saved" onDone={() => setEdit(null)} submit={(v: never) => A.saveTemplate({ id: t?.id, ...(v as object) } as never)} defaults={{ name: t?.name ?? "", category: t?.category ?? "", business_id: t?.business_id ?? ctx.businessId ?? "", subject: t?.subject ?? "", body: t?.body ?? "" }}
        fields={[{ name: "name", label: "Name", required: true }, { name: "business_id", label: "Business", type: "select", options: named(ctx.businesses, ctx.orgWide ? "All businesses" : undefined) }, { name: "category", label: "Category", wide: true, list: TEMPLATE_CATEGORIES }, { name: "subject", label: "Subject", wide: true }, { name: "body", label: "Message", type: "textarea", hint: PLACEHOLDERS }]} /></FormDialog>
    </Page>
  );
}

export function Meetings({ items, past }: { items: Meeting[]; past: boolean }) {
  const { ctx } = useApp(), can = useCan("tasks.write");
  const [edit, setEdit] = useState<Meeting | "new" | null>(null), m = edit && edit !== "new" ? edit : null;
  return (
    <Page title="Meetings" count={items.length} actions={can && <Button size="sm" onClick={() => setEdit("new")}>New meeting</Button>}>
      <Tabs items={[{ label: "Upcoming", href: "/meetings", active: !past }, { label: "Past", href: "/meetings?view=past", active: past }]} />
      <Panel>{items.length === 0 ? <Empty title={past ? "No past meetings" : "No upcoming meetings"} /> : <ul className="divide-y text-sm">{items.map((x) => <li key={x.id} className="flex flex-wrap items-center gap-3 py-2.5"><div className="min-w-0 flex-1"><p className={cn("font-medium", x.status === "canceled" && "line-through")}>{x.title}</p><p className="text-muted-foreground">{date(x.starts_at, ctx.timezone, true)}{x.contact_name && <> with <Link className={linkClass} href={`/contacts/${x.contact_id}`}>{x.contact_name}</Link></>}{x.location && `, ${x.location}`}</p></div>
        <Pill>{{ manual: "Added here", cal: "Cal.com", google: "Google Calendar" }[x.source]}</Pill>{can && <><Select aria-label={`Status of ${x.title}`} className="w-auto" value={x.status} onChange={async (e) => { const r = await A.setMeetingStatus({ id: x.id, status: e.target.value as "completed" }); if (!r.ok) toast.error(r.error); }} options={[{ value: "scheduled", label: "Scheduled" }, { value: "completed", label: "Completed" }, { value: "no_show", label: "No-show" }, { value: "canceled", label: "Canceled" }]} />{x.source === "manual" && <Button size="sm" variant="outline" onClick={() => setEdit(x)}>Edit</Button>}</>}</li>)}</ul>}</Panel>
      <FormDialog title={m ? "Edit meeting" : "New meeting"} open={!!edit} onOpenChange={() => setEdit(null)}><RecordForm success="Meeting saved" onDone={() => setEdit(null)} labels={{ contact_id: m?.contact_name }} submit={(v: never) => A.saveMeeting({ id: m?.id, ...(v as object) } as never)}
        defaults={{ title: m?.title ?? "", business_id: m?.business_id ?? ctx.businessId ?? ctx.businesses[0]?.id ?? "", contact_id: m?.contact_id ?? null, starts_at: m ? toLocal(m.starts_at, ctx.timezone) : "", minutes: m ? (new Date(m.ends_at).getTime() - new Date(m.starts_at).getTime()) / 60000 : 30, location: m?.location ?? "", notes: m?.notes ?? "" }}
        fields={[{ name: "title", label: "Title", required: true, wide: true }, { name: "starts_at", label: "Starts", type: "datetime-local", hint: ctx.timezone }, { name: "minutes", label: "Length in minutes", type: "number" }, { name: "business_id", label: "Business", type: "select", options: named(ctx.businesses) }, { name: "contact_id", label: "Contact", type: "contact" }, { name: "location", label: "Place or link", wide: true, hint: "This records the meeting here. It does not send an invitation." }, { name: "notes", label: "Notes", type: "textarea" }]} /></FormDialog>
    </Page>
  );
}

export type Endpoint = { id: string; business_id: string; kind: string; last_received_at: Date | null };
export function Integrations({ mailboxes, endpoints, google, dev, notice, overview, children }: { overview: React.ReactNode; children?: React.ReactNode; mailboxes: Mailbox[]; endpoints: Endpoint[]; google: boolean; dev: boolean; notice?: string }) {
  const { ctx } = useApp(), mail = useCan("email.write"), admin = useCan("settings.manage");
  const [business, setBusiness] = useState(ctx.businessId ?? ctx.businesses[0]?.id ?? ""), [address, setAddress] = useState(""), [secret, setSecret] = useState<{ url: string; secret: string } | null>(null);
  const name = (id: string) => ctx.businesses.find((b) => b.id === id)?.name ?? "Another business";
  const copy = (label: string, v: string) => <div className="flex gap-2"><Input readOnly aria-label={label} value={v} /><Button aria-label={`Copy ${label}`} onClick={() => void navigator.clipboard.writeText(v).then(() => toast.success("Copied"))}><Copy /></Button></div>;
  return (
    <Page title="Integrations"><div className="grid max-w-3xl gap-4">
      {notice && <p role="status" className="rounded-lg border bg-card px-4 py-2 text-sm">{notice}</p>}
      {overview}
      <h2 className="mt-4 text-base font-semibold">Set up</h2>
      <label className="flex items-center gap-2 text-sm">Connect for<Select className="w-60" value={business} onChange={(e) => setBusiness(e.target.value)} options={named(ctx.businesses)} /></label>
      <div id="mailboxes" className="scroll-mt-20"><Panel title="Mailboxes"><div className="grid gap-4 text-sm">
        {mailboxes.length > 0 && <ul className="divide-y">{mailboxes.map((m) => <li key={m.id} className="flex flex-wrap items-center gap-3 py-2"><div className="min-w-0 flex-1"><p className="font-medium">{m.address}</p><p className="text-muted-foreground">{name(m.business_id)}, {m.provider === "gmail" ? "Gmail" : "local test mailbox"}{m.last_error && <span className="text-destructive">. {m.last_error}</span>}</p></div><Pill color={m.status === "connected" ? "#16A34A" : "#D97706"}>{{ connected: "Connected", needs_reconnect: "Reconnect needed", disconnected: "Disconnected" }[m.status]}</Pill>{mail && m.status !== "disconnected" && <DailyLimit id={m.id} value={m.daily_limit} />}{mail && m.status !== "disconnected" && <TicketSwitch id={m.id} on={m.create_tickets} />}{mail && m.status !== "disconnected" && <ActionButton size="sm" variant="ghost" confirm="Disconnect this mailbox? Saved access is deleted and waiting emails are canceled. Conversations stay." run={() => A.disconnectMailbox({ id: m.id })}>Disconnect</ActionButton>}</li>)}</ul>}
        {mail && <div className="grid gap-1.5"><div><Button size="sm" disabled={!google || !business} nativeButton={!google || !business} render={google && business ? <a href={`/api/google/start?business=${business}`} /> : undefined}>Connect Gmail and Google Calendar</Button></div><p className="text-muted-foreground">{google ? "Stores mail only from people in your contacts. Calendar access is read-only." : "Unavailable: this server has no GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET."}</p></div>}
        {mail && dev && <form className="flex flex-wrap items-center gap-2" onSubmit={async (e) => { e.preventDefault(); const r = await A.connectLocal({ business_id: business, address }); if (r.ok) setAddress(""); else toast.error(r.error); }}><Input type="email" required aria-label="Test mailbox address" placeholder="me@business.example" className="w-64" value={address} onChange={(e) => setAddress(e.target.value)} /><Button size="sm" variant="outline" type="submit">Add test mailbox</Button><span className="text-muted-foreground">Development only. Delivers to the local mail catcher.</span></form>}</div></Panel></div>
      <div id="calcom" className="scroll-mt-20"><Panel title="Cal.com bookings"><div className="grid gap-3 text-sm">
        {endpoints.map((w) => <div key={w.id} className="flex items-center gap-3"><span className="flex-1">{name(w.business_id)}</span><span className="text-muted-foreground">{w.last_received_at ? `Last booking event ${ago(w.last_received_at)}` : "Nothing received yet"}</span>{admin && <ActionButton size="sm" variant="ghost" confirm="Remove this webhook? Bookings stop arriving." run={() => A.deleteWebhook({ id: w.id })}>Remove</ActionButton>}</div>)}
        {secret ? <div className="grid gap-2"><p>In Cal.com, add a webhook with this address and secret for booking created, rescheduled and canceled. The secret is not shown again.</p>{copy("Webhook address", secret.url)}{copy("Webhook secret", secret.secret)}</div>
          : admin && !endpoints.some((w) => w.business_id === business) && <div><Button size="sm" variant="outline" disabled={!business} onClick={async () => { const r = await A.createCalWebhook({ business_id: business }); if (r.ok) setSecret(r.data); else toast.error(r.error); }}>Create webhook</Button></div>}</div></Panel></div>
      {children}
    </div></Page>
  );
}
