"use client";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import * as A from "@/app/actions/service";
import { FilePick, upload } from "@/components/file-pick";
import Link from "@/components/link";
import { Prose } from "@/components/prose";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PROJECT_STATUS } from "@/lib/constants";
import { TICKET_PRIORITY, TICKET_STATUS } from "@/lib/forms";
import { ago, date, fileSize, span } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { Result } from "@/server/action";
import type { AccessRow, Article, SharedFile, TicketMessage, TicketRow, TicketStats } from "@/server/service";
import { useApp, useCan } from "./app-context";
import { ActionButton, FormDialog, named, opts, RecordForm, Select } from "./form";
import { Box, CopyBox, table } from "./marketing";
import { Empty, Facts, linkClass, Page, Panel, Pill, Tabs } from "./ui";

const COLOR = { new: "#2563EB", open: "#2563EB", awaiting: "#D97706", in_progress: "#4F46E5", resolved: "#16A34A", closed: "#64748B", urgent: "#DC2626", high: "#D97706", medium: "#64748B", low: "#94A3B8" } as const;
type Product = { id: string; name: string; business_id: string };

export function Tickets({ items, stats, view, views, q, products }: { items: TicketRow[]; stats: TicketStats; view: string; views: Record<string, string>; q: string; products: Product[] }) {
  const { ctx, lookups } = useApp(), can = useCan("tickets.write"), router = useRouter(), [open, setOpen] = useState(false);
  return <Page title="Support tickets" count={items.length} actions={can && <Button size="sm" onClick={() => setOpen(true)}>New ticket</Button>}>
    <dl className="grid grid-cols-2 gap-3 text-sm lg:grid-cols-4">{([["Need an answer from us", stats.open, "new, open and in progress"], ["Never answered", stats.unanswered, "no reply sent yet"], ["Median first reply", span(stats.response), `${stats.answered} tickets, last 30 days`], ["Median time to resolve", span(stats.resolution), `${stats.resolved} tickets, last 30 days`]] as const).map(([k, v, h]) => <div key={k} className="rounded-lg border bg-card p-3"><dt className="text-muted-foreground">{k}</dt><dd className="text-xl font-semibold tabular-nums">{v}</dd><dd className="text-xs text-muted-foreground">{h}</dd></div>)}</dl>
    <div className="flex flex-wrap items-center gap-3"><Tabs items={Object.entries(views).map(([k, label]) => ({ label, href: `/tickets?view=${k}`, active: k === view }))} /><form className="ml-auto" role="search"><input type="hidden" name="view" value="all" /><Input type="search" name="q" defaultValue={q} aria-label="Search tickets" placeholder="Search all tickets" className="w-60 bg-card" /></form></div>
    <Box>{items.length === 0 ? <Empty title={q ? "No tickets match" : "No tickets here"}>{!q && "Create one, turn an email into a ticket from the inbox, or let a support mailbox make them. Mailbox settings are on the Integrations page."}</Empty> : <table className={table}><thead><tr><th>Ticket</th><th>Customer</th><th>Status</th><th>Priority</th><th>Assigned to</th><th>Last message</th></tr></thead><tbody>{items.map((t) => <tr key={t.id}><td className="min-w-56"><Link className={linkClass} href={`/tickets/${t.id}`}>#{t.number} {t.subject}</Link></td><td>{t.contact ?? t.company ?? "No contact"}</td><td><Pill color={COLOR[t.status]}>{TICKET_STATUS[t.status]}</Pill></td><td><Pill color={COLOR[t.priority]}>{TICKET_PRIORITY[t.priority]}</Pill></td><td>{t.assignee ?? "Nobody"}</td><td suppressHydrationWarning className="whitespace-nowrap">{ago(t.last_message_at)}</td></tr>)}</tbody></table>}</Box>
    <FormDialog title="New ticket" open={open} onOpenChange={setOpen}><RecordForm submitLabel="Create" submit={(v: never) => A.createTicket(v)} onDone={(id) => router.push(`/tickets/${id}`)} defaults={{ subject: "", business_id: ctx.businessId ?? ctx.businesses[0]?.id ?? "", priority: "medium", contact_id: null, company_id: null, product_id: "", assignee_id: ctx.userId, body: "", from_customer: true }}
      fields={(v) => [{ name: "subject", label: "Subject", required: true, wide: true }, { name: "contact_id", label: "Contact", type: "contact" }, { name: "company_id", label: "Company", type: "company", hint: "Leave empty to use the contact's company" }, { name: "business_id", label: "Business", type: "select", options: named(ctx.businesses) }, { name: "product_id", label: "Product", type: "select", options: named(products.filter((p) => p.business_id === v.business_id), "None") }, { name: "priority", label: "Priority", type: "select", options: opts(TICKET_PRIORITY) }, { name: "assignee_id", label: "Assigned to", type: "select", options: named(lookups.members, "Nobody") }, { name: "body", label: "What happened", type: "textarea", hint: "Kept as an internal note" }, { name: "from_customer", label: "These are the customer's words", type: "checkbox" }]} /></FormDialog></Page>;
}

export function TicketPage({ t, messages, pending, mailboxes, products, portal, ai }: { t: TicketRow; messages: TicketMessage[]; pending: { id: string; status: string; error: string | null; body: string }[]; mailboxes: { id: string; address: string; business_id: string }[]; products: Product[]; portal: boolean; ai: boolean }) {
  const { ctx, lookups } = useApp(), can = useCan("tickets.write"), mail = useCan("email.write"), useAi = useCan("ai.use"), router = useRouter();
  const boxes = mailboxes.filter((m) => (t.mailbox_id ? m.id === t.mailbox_id : m.business_id === t.business_id)), byEmail = mail && !!t.email && boxes.length > 0;
  const [how, setHow] = useState<"portal" | "email" | "note">(t.thread_id && byEmail ? "email" : portal ? "portal" : byEmail ? "email" : "note"), [body, setBody] = useState(""), [files, setFiles] = useState<File[]>([]), [box, setBox] = useState(boxes[0]?.id ?? ""), [help, setHelp] = useState<{ articles: { id: string; title: string }[]; unsure: string } | null>(null), [error, setError] = useState(""), [busy, start] = useTransition(), [edit, setEdit] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const change = async (v: Partial<Parameters<typeof A.updateTicket>[0]>) => { const r = await A.updateTicket({ id: t.id, ...v }); if (r.ok) router.refresh(); else toast.error(r.error); };
  const send = async (): Promise<Result<unknown>> => {
    setError("");
    if (how === "email") { const r = await A.emailTicketReply({ id: t.id, mailbox_id: box, body }); if (r.ok) { setBody(""); setHelp(null); router.refresh(); } return r; }
    const r = await A.addTicketMessage({ id: t.id, kind: how === "note" ? "note" : "reply", body });
    if (r.ok) { const failed = await upload("/api/files", files, { message_id: r.data }); setBody(""); setFiles([]); setHelp(null); if (failed) setError(`The message was saved. ${failed}`); router.refresh(); }
    return r;
  };
  const write = () => start(async () => { setError(""); const r = await A.draftReply({ id: t.id }); if (!r.ok) return setError(r.error); setBody(r.data.reply); setHelp(r.data); area.current?.focus(); });
  const KIND = { customer: "Customer", reply: "Reply", note: "Internal note" };
  return <Page title={`#${t.number} ${t.subject}`} actions={can && <Button size="sm" variant="outline" onClick={() => setEdit(true)}>Edit</Button>}>
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="grid grid-cols-1 gap-4">
        {messages.length === 0 && <div className="rounded-lg border bg-card"><Empty title="No messages yet" /></div>}
        <ol className="grid grid-cols-1 gap-3" aria-label="Conversation">{messages.map((m) => <li key={m.id} className={cn("grid grid-cols-1 gap-2 rounded-lg border p-4 text-sm", m.kind === "note" ? "border-dashed bg-warning/5" : m.kind === "reply" ? "bg-muted/50" : "bg-card")}>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Pill>{KIND[m.kind]}</Pill><span>{m.kind === "customer" ? (m.author ?? t.contact) : m.author}</span>{m.emailed && <span>by email</span>}<span className="ml-auto">{date(m.created_at, ctx.timezone, true)}</span></div><p className="break-words whitespace-pre-wrap">{m.body}</p>
          {m.files.map((f) => <a key={f.id} className="justify-self-start break-all text-primary hover:underline" href={`/api/files/${f.id}`} download>{f.name} ({fileSize(f.size)})</a>)}</li>)}</ol>
        {pending.map((p) => <div key={p.id} className="grid grid-cols-1 gap-1 rounded-lg border border-warning/50 bg-warning/10 p-4 text-sm"><p className="font-medium">{p.status === "failed" ? "This email was not sent" : p.status === "draft" ? "Email draft, not approved" : "Email is on its way"}</p>{p.error && <p>{p.error}</p>}<p className="line-clamp-2 text-muted-foreground">{p.body}</p>{t.thread_id && <Link className={linkClass} href={`/inbox?view=all&thread=${t.thread_id}`}>Open in inbox</Link>}</div>)}
        {can && <Panel title="Answer" actions={useAi && <Button size="sm" variant="outline" disabled={busy || !ai} title={ai ? undefined : "Add a Claude key on the Integrations page first"} onClick={write}>{busy ? "Writing" : ai ? "Draft with AI" : "AI is not set up"}</Button>}><div className="grid grid-cols-1 gap-3 text-sm">
          <div role="radiogroup" aria-label="Send as" className="flex flex-wrap gap-x-5 gap-y-2">{([["portal", "Reply in the portal", portal], ["email", "Reply by email", byEmail], ["note", "Internal note", true]] as const).map(([k, l, ok]) => <label key={k} className={cn("flex items-center gap-2", !ok && "text-muted-foreground")}><input type="radio" name="how" className="accent-primary" disabled={!ok} checked={how === k} onChange={() => setHow(k)} />{l}</label>)}</div>
          {(!portal || !byEmail) && <p className="text-xs text-muted-foreground">{[!portal && "This customer has not joined the portal.", !byEmail && (t.email ? "No connected mailbox belongs to this business." : "This ticket has no contact with an email address.")].filter(Boolean).join(" ")}</p>}
          {how === "email" && boxes.length > 1 && <Select aria-label="Send from" value={box} onChange={(e) => setBox(e.target.value)} options={boxes.map((b) => ({ value: b.id, label: b.address }))} />}
          <Textarea ref={area} aria-label="Message" rows={6} value={body} onChange={(e) => setBody(e.target.value)} />
          {help && <div className="grid gap-1 rounded-md border bg-muted/50 p-3 text-xs"><p>Written by AI. Read it before sending.</p>{help.unsure && <p className="font-medium">Check: {help.unsure}</p>}{help.articles.length > 0 && <p>Used: {help.articles.map((a, i) => <span key={a.id}>{i > 0 && ", "}<Link className={linkClass} href={`/knowledge/${a.id}`}>{a.title}</Link></span>)}</p>}</div>}
          {how === "email" ? <p className="text-xs text-muted-foreground">Files cannot be sent by email yet. Share them in the portal instead.</p> : <FilePick files={files} onChange={setFiles} />}
          {error && <p role="alert" className="text-destructive">{error}</p>}
          <div><ActionButton key={how} disabled={!body.trim() || (how === "email" && !box)} confirm={how === "email" ? `Send this email to ${t.email} from ${boxes.find((b) => b.id === box)?.address}?` : how === "portal" ? `Show this reply to ${t.contact}?` : undefined} run={send} success={how === "email" ? "Email approved" : how === "portal" ? "Reply sent" : "Note added"}>{how === "note" ? "Add note" : "Send reply"}</ActionButton></div></div></Panel>}
      </div>
      <div className="grid grid-cols-1 gap-4"><Panel title="Handling"><div className="grid grid-cols-1 gap-3 text-sm">
          <label className="grid gap-1.5 font-medium">Status<Select disabled={!can} value={t.status} onChange={(e) => void change({ status: e.target.value as TicketRow["status"] })} options={opts(TICKET_STATUS)} /></label><label className="grid gap-1.5 font-medium">Priority<Select disabled={!can} value={t.priority} onChange={(e) => void change({ priority: e.target.value as TicketRow["priority"] })} options={opts(TICKET_PRIORITY)} /></label>
          <label className="grid gap-1.5 font-medium">Assigned to<Select disabled={!can} value={t.assignee_id ?? ""} onChange={(e) => void change({ assignee_id: e.target.value })} options={named(lookups.members, "Nobody")} /></label><label className="grid gap-1.5 font-medium">Product<Select disabled={!can} value={t.product_id ?? ""} onChange={(e) => void change({ product_id: e.target.value })} options={named(products.filter((p) => p.business_id === t.business_id), "None")} /></label></div></Panel>
        <Panel title="Details"><Facts items={[["Contact", t.contact_id && <Link className={linkClass} href={`/contacts/${t.contact_id}`}>{t.contact}</Link>], ["Company", t.company_id && <Link className={linkClass} href={`/companies/${t.company_id}`}>{t.company}</Link>], ["Business", ctx.businesses.find((b) => b.id === t.business_id)?.name], ["Came from", { staff: "Entered by the team", email: "Email", portal: "Customer portal" }[t.source]], ["Opened", date(t.created_at, ctx.timezone, true)], ["First reply", t.first_response_at ? `after ${span(t.response_seconds)}` : "Not answered yet"], ["Resolved", t.resolved_at ? `after ${span(t.resolve_seconds)}` : "Not resolved yet"]]} /></Panel></div></div>
    <FormDialog title="Edit ticket" open={edit} onOpenChange={setEdit}><RecordForm success="Ticket saved" onDone={() => setEdit(false)} submit={(v: never) => A.editTicket({ id: t.id, ...(v as object) } as never)} labels={{ contact_id: t.contact, company_id: t.company }} defaults={{ subject: t.subject, contact_id: t.contact_id, company_id: t.company_id }} fields={[{ name: "subject", label: "Subject", required: true, wide: true }, { name: "contact_id", label: "Contact", type: "contact", hint: "In the portal, the ticket is visible to this contact." }, { name: "company_id", label: "Company", type: "company" }]} /></FormDialog></Page>;
}

// ---------------------------------------------------------------- knowledge base
const VIS = { internal: ["Internal", "#64748B"], public: ["Public", "#2563EB"] } as const, ART = { draft: ["Draft", "#D97706"], published: ["Published", "#16A34A"], archived: ["Archived", "#64748B"] } as const;
function ArticleForm({ a, products, onDone }: { a?: Article; products: Product[]; onDone: (id: string) => void }) {
  const { ctx } = useApp();
  return <RecordForm success="Article saved" onDone={onDone} submit={(v: never) => A.saveArticle({ id: a?.id, ...(v as object) } as never)} defaults={{ title: a?.title ?? "", category: a?.category ?? "", business_id: a?.business_id ?? ctx.businessId ?? ctx.businesses[0]?.id ?? "", product_id: a?.product_id ?? "", visibility: a?.visibility ?? "internal", status: a?.status ?? "draft", body: a?.body ?? "" }}
    fields={(v) => [{ name: "title", label: "Title", required: true, wide: true }, { name: "business_id", label: "Business", type: "select", options: named(ctx.businesses) }, { name: "product_id", label: "Product", type: "select", options: named(products.filter((p) => p.business_id === v.business_id), "None") }, { name: "category", label: "Category" }, { name: "visibility", label: "Who can read it", type: "select", options: opts({ internal: "Our team only", public: "Everyone, on the help site" }) }, { name: "status", label: "Status", type: "select", options: opts({ draft: "Draft", published: "Published", archived: "Archived" }) }, { name: "body", label: "Article", type: "textarea", required: true, hint: "Start a line with # for a heading, or with - for a list." }]} />;
}
export function Knowledge({ items, products, q, base, live }: { items: Article[]; products: Product[]; q: string; base: string; live: string[] }) {
  const { ctx } = useApp(), can = useCan("knowledge.write"), router = useRouter(), [open, setOpen] = useState(false);
  return <Page title="Knowledge base" count={items.length} actions={can && <Button size="sm" onClick={() => setOpen(true)}>New article</Button>}>
    <form className="flex gap-2" role="search"><Input type="search" name="q" defaultValue={q} aria-label="Search articles" placeholder="Search titles and text" className="max-w-sm bg-card" /><Button type="submit" variant="outline">Search</Button></form>
    <Box>{items.length === 0 ? <Empty title={q ? "No articles match" : "No articles yet"}>{!q && "Published articles help your team answer tickets and give AI drafts facts to use. Public ones also appear on a help site."}</Empty> : <table className={table}><thead><tr><th>Title</th><th>Business</th><th>Product</th><th>Category</th><th>Readers</th><th>Status</th><th>Updated</th></tr></thead><tbody>{items.map((a) => <tr key={a.id}><td><Link className={linkClass} href={`/knowledge/${a.id}`}>{a.title}</Link></td><td>{ctx.businesses.find((b) => b.id === a.business_id)?.name}</td><td>{a.product ?? "None"}</td><td>{a.category || "None"}</td><td><Pill color={VIS[a.visibility][1]}>{VIS[a.visibility][0]}</Pill></td><td><Pill color={ART[a.status][1]}>{ART[a.status][0]}</Pill></td><td>{date(a.updated_at, ctx.timezone)}</td></tr>)}</tbody></table>}</Box>
    {live.length > 0 && <Panel title="Help sites"><div className="grid grid-cols-1 gap-3 text-sm">{ctx.businesses.filter((b) => live.includes(b.id)).map((b) => <div key={b.id} className="grid gap-1"><span>{b.name}</span><CopyBox label={`Help site of ${b.name}`} value={`${base}/kb/${b.id}`} /></div>)}</div></Panel>}
    <FormDialog title="New article" open={open} onOpenChange={setOpen}><ArticleForm products={products} onDone={(id) => router.push(`/knowledge/${id}`)} /></FormDialog></Page>;
}
export function ArticlePage({ a, products, base }: { a: Article; products: Product[]; base: string }) {
  const can = useCan("knowledge.write"), [edit, setEdit] = useState(false), open = a.status === "published" && a.visibility === "public";
  return <Page title={a.title} actions={<><Pill color={VIS[a.visibility][1]}>{VIS[a.visibility][0]}</Pill><Pill color={ART[a.status][1]}>{ART[a.status][0]}</Pill>{open && <Button size="sm" variant="outline" nativeButton={false} render={<a href={`${base}/kb/${a.business_id}/${a.id}`} target="_blank" rel="noopener noreferrer" />}>Open public page</Button>}{can && <Button size="sm" onClick={() => setEdit(true)}>Edit</Button>}</>}>
    <Panel className="max-w-3xl"><div className="grid gap-3 text-sm"><p className="text-muted-foreground">{[a.product, a.category].filter(Boolean).join(", ")}</p><Prose text={a.body} /></div></Panel>
    <FormDialog title="Edit article" open={edit} onOpenChange={setEdit}><ArticleForm a={a} products={products} onDone={() => setEdit(false)} /></FormDialog></Page>;
}

// ---------------------------------------------------------------- portal
export function PortalAccess({ items, base }: { items: AccessRow[]; base: string }) {
  const { ctx } = useApp();
  return <Page title="Customer portal" count={items.length}>
    <p className="max-w-3xl text-sm">Customers sign in at <span className="font-medium">{base}/portal</span> and see their own tickets, sent proposals and contracts, issued invoices, shared files, projects you posted an update on, and meetings. Invite someone from their contact page.</p>
    <Box>{items.length === 0 ? <Empty title="Nobody has portal access yet">Open a contact and choose Invite to portal.</Empty> : <table className={table}><thead><tr><th>Contact</th><th>Email</th><th>Business</th><th>Sees</th><th>State</th><th>Last visit</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>{items.map((a) => <tr key={a.id}><td><Link className={linkClass} href={`/contacts/${a.contact_id}`}>{a.contact}</Link></td><td>{a.email}</td><td>{ctx.businesses.find((b) => b.id === a.business_id)?.name}</td><td>{a.whole_company ? "Whole company" : "Own records"}</td><td><AccessState a={a} /></td><td suppressHydrationWarning>{a.last_seen_at ? ago(a.last_seen_at) : "Never"}</td><td className="text-right"><Revoke a={a} /></td></tr>)}</tbody></table>}</Box></Page>;
}
const AccessState = ({ a }: { a: AccessRow }) => <Pill color={a.accepted_at ? "#16A34A" : "#D97706"}>{a.accepted_at ? "Active" : a.expired ? "Invitation expired" : "Invited"}</Pill>;
const Revoke = ({ a }: { a: AccessRow }) => <ActionButton size="sm" variant="ghost" confirm={`Remove portal access for ${a.contact}? It stops at once.`} run={() => A.revokePortal({ id: a.id })} success="Access removed">Remove</ActionButton>;
export function ContactPortal({ contact, emails, hasCompany, access }: { contact: string; emails: string[]; hasCompany: boolean; access: AccessRow[] }) {
  const { ctx } = useApp(), can = useCan("portal.manage"), [open, setOpen] = useState(false), [link, setLink] = useState("");
  if (!can) return null;
  return <Panel title="Customer portal" actions={emails.length > 0 && <Button size="sm" variant="ghost" onClick={() => { setLink(""); setOpen(true); }}>Invite to portal</Button>}>
    {access.length === 0 ? <p className="text-sm text-muted-foreground">{emails.length ? "No access yet." : "Add an email address to invite this contact."}</p> : <ul className="grid gap-2 text-sm">{access.map((a) => <li key={a.id} className="flex flex-wrap items-center gap-2"><span className="flex-1">{ctx.businesses.find((b) => b.id === a.business_id)?.name}{a.whole_company && ", whole company"}</span><AccessState a={a} /><Revoke a={a} /></li>)}</ul>}
    <FormDialog title="Invite to portal" open={open} onOpenChange={setOpen}>{link ? <div className="grid grid-cols-1 gap-3 text-sm"><p>Send this link to the customer yourself. It works once, for 14 days, and only for the address you chose. It is not shown again.</p><CopyBox label="Invitation link" value={link} /></div>
      : <RecordForm submitLabel="Create link" submit={(v: never) => A.invitePortal({ contact_id: contact, ...(v as object) } as never)} onDone={setLink} defaults={{ business_id: ctx.businessId ?? ctx.businesses[0]?.id ?? "", email: emails[0] ?? "", whole_company: false }} fields={[{ name: "business_id", label: "Business", type: "select", options: named(ctx.businesses) }, { name: "email", label: "Email address", type: "select", options: emails.map((e) => ({ value: e, label: e })) }, ...(hasCompany ? [{ name: "whole_company", label: "Also show the whole company's records", type: "checkbox" as const, wide: true, hint: "Includes colleagues' tickets and all invoices of the company." }] : [])]} />}</FormDialog></Panel>;
}
export function Files({ items, link }: { items: SharedFile[]; link: { contact_id: string } | { company_id: string } }) {
  const { ctx } = useApp(), can = useCan("contacts.write"), share = useCan("portal.manage"), router = useRouter(), [files, setFiles] = useState<File[]>([]), [business, setBusiness] = useState(ctx.businessId ?? ctx.businesses[0]?.id ?? ""), [error, setError] = useState(""), [busy, start] = useTransition();
  const add = () => start(async () => { setError((await upload("/api/files", files, { ...link, business_id: business })) ?? ""); setFiles([]); router.refresh(); });
  return <Panel title="Files"><div className="grid grid-cols-1 gap-3 text-sm">{items.length === 0 ? <p className="text-muted-foreground">No files yet.</p> : <ul className="grid grid-cols-1 gap-2">{items.map((f) => <li key={f.id} className="grid grid-cols-1 gap-1"><a className="break-all text-primary hover:underline" href={`/api/files/${f.id}`} download>{f.name}</a><span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">{fileSize(f.size)}, {date(f.created_at, ctx.timezone)}
      {share && <label className="flex items-center gap-1.5"><input type="checkbox" className="accent-primary" checked={f.shared} onChange={async (e) => { const r = await A.shareFile({ id: f.id, shared: e.target.checked }); if (!r.ok) toast.error(r.error); }} />In portal<span className="sr-only"> {f.name}</span></label>}{can && <ActionButton size="sm" variant="ghost" confirm={`Delete ${f.name}?`} run={() => A.deleteFile({ id: f.id })}>Delete</ActionButton>}</span></li>)}</ul>}
    {can && <details><summary className="cursor-pointer font-medium text-primary">Add files</summary><div className="mt-3 grid grid-cols-1 gap-3"><Select aria-label="Business the files belong to" value={business} onChange={(e) => setBusiness(e.target.value)} options={named(ctx.businesses)} /><FilePick files={files} onChange={setFiles} /><div><Button size="sm" disabled={!files.length || busy} onClick={add}>{busy ? "Uploading" : "Upload"}</Button></div></div></details>}{error && <p role="alert" className="text-destructive">{error}</p>}</div></Panel>;
}
export function ProjectUpdates({ deal, status, items }: { deal: string; status: string | null; items: { id: string; body: string; author: string | null; created_at: Date }[] }) {
  const { ctx } = useApp(), can = useCan("portal.manage"), [body, setBody] = useState("");
  return <Panel title="Updates for the customer"><div className="grid grid-cols-1 gap-3 text-sm"><p className="text-xs text-muted-foreground">Shown in the portal with this deal&apos;s title{status && ` and delivery status (${PROJECT_STATUS[status as keyof typeof PROJECT_STATUS]})`}. The first update makes the project visible there.</p>
    {items.map((u) => <div key={u.id}><div className="flex items-center gap-2 text-xs text-muted-foreground"><span>{date(u.created_at, ctx.timezone)}, {u.author}</span>{can && <ActionButton size="sm" variant="ghost" className="ml-auto" confirm="Delete this update? It disappears from the portal." run={() => A.deleteUpdate({ id: u.id })}>Delete</ActionButton>}</div><p className="break-words whitespace-pre-wrap">{u.body}</p></div>)}
    {can && <><Textarea aria-label="New update" rows={3} value={body} onChange={(e) => setBody(e.target.value)} /><div><ActionButton size="sm" disabled={!body.trim()} run={() => A.postUpdate({ deal_id: deal, body })} success="Update posted" onDone={() => setBody("")}>Post update</ActionButton></div></>}</div></Panel>;
}
export function TicketList({ items }: { items: TicketRow[] }) {
  return <Panel title="Support tickets">{items.length === 0 ? <p className="text-sm text-muted-foreground">No tickets.</p> : <ul className="grid grid-cols-1 gap-2 text-sm">{items.map((t) => <li key={t.id} className="flex items-start justify-between gap-2"><Link className={linkClass} href={`/tickets/${t.id}`}>#{t.number} {t.subject}</Link><Pill color={COLOR[t.status]}>{TICKET_STATUS[t.status]}</Pill></li>)}</ul>}</Panel>;
}
export function MakeTicket({ thread }: { thread: string }) {
  const can = useCan("tickets.write"), router = useRouter();
  return can ? <ActionButton size="sm" variant="outline" run={() => A.ticketFromThread({ thread_id: thread })} onDone={(id) => router.push(`/tickets/${id}`)}>Make ticket</ActionButton> : null;
}
/** Every new conversation in this mailbox becomes a ticket, also from people who are not contacts yet. */
export function TicketSwitch({ id, on }: { id: string; on: boolean }) {
  return <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={on} onChange={async (e) => { const r = await A.setMailboxTickets({ id, on: e.target.checked }); if (r.ok) toast.success("Mailbox saved"); else toast.error(r.error); }} />Turn new email into tickets</label>;
}
