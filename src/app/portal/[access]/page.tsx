import { notFound, redirect } from "next/navigation";
import Link from "@/components/link";
import { PortalMessage } from "@/components/portal";
import { DOCUMENT } from "@/lib/billing";
import { PROJECT_STATUS } from "@/lib/constants";
import { TICKET_STATUS } from "@/lib/forms";
import { date, fileSize, money } from "@/lib/format";
import { getVerifiedUser } from "@/server/context";
import { withUser } from "@/server/db";
import { myPortals, portalOverview } from "@/server/service";
const Section = ({ title, empty, children }: { title: string; empty?: string | false; children?: React.ReactNode }) => <section className="grid grid-cols-1 content-start gap-2"><h2 className="font-medium">{title}</h2>{empty ? <p className="text-sm text-muted-foreground">{empty}</p> : children}</section>;
const list = "divide-y rounded-lg border bg-card text-sm", row = "flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3";
const ANSWER: Record<string, string> = { sent: "Waiting for your answer", accepted: "Accepted", declined: "Declined" };
export default async function Page({ params }: { params: Promise<{ access: string }> }) {
  const [user, { access }] = [await getVerifiedUser(), await params];
  if (!user) redirect("/login?next=/portal");
  const d = await withUser(user.id, async (tx) => { const o = await portalOverview(tx, access); return o && { o, portal: (await myPortals(tx)).find((p) => p.id === access) }; });
  if (!d?.portal) notFound();
  const { o, portal } = d, tz = "UTC";
  return <>
    <header className="flex flex-wrap items-end justify-between gap-2 border-t-4 pt-4" style={{ borderColor: portal.brand.color }}><h1 className="text-2xl font-semibold tracking-tight">{portal.brand.name}</h1><span className="flex gap-4 text-sm">{portal.knowledge && <Link className="text-primary hover:underline" href={`/kb/${portal.brand.id}`}>Help articles</Link>}{portal.brand.booking_url && /^https?:\/\//.test(portal.brand.booking_url) && <a className="text-primary hover:underline" href={portal.brand.booking_url} rel="noopener noreferrer">Book a meeting</a>}</span></header>
    <Section title="Support requests" empty={!o.tickets.length && "You have not asked for help yet."}><ul className={list}>{o.tickets.map((t) => <li key={t.id}><Link className={`${row} hover:bg-muted/50`} href={`/portal/${access}/tickets/${t.id}`}><span className="min-w-0 font-medium break-words">#{t.number} {t.subject}</span><span className="text-muted-foreground">{t.status === "awaiting" ? "Waiting for your reply" : TICKET_STATUS[t.status]}, {date(t.at, tz)}</span></Link></li>)}</ul></Section>
    <details className="group"><summary className="cursor-pointer text-sm font-medium text-primary">New support request</summary><div className="mt-3"><PortalMessage access={access} /></div></details>
    <Section title="Invoices" empty={!o.invoices.length && "No invoices."}><ul className={list}>{o.invoices.map((i) => <li key={i.token}><Link className={`${row} hover:bg-muted/50`} href={`/i/${i.token}`}><span className="font-medium">{i.number}</span><span className="text-muted-foreground tabular-nums">{money(i.total_minor, i.currency)}, {i.paid_minor >= i.total_minor ? "paid" : `${money(i.total_minor - i.paid_minor, i.currency)} due ${date(i.due_on, tz)}`}</span></Link></li>)}</ul></Section>
    <Section title="Proposals and contracts" empty={!o.documents.length && "No documents to review."}><ul className={list}>{o.documents.map((p) => <li key={p.token}><Link className={`${row} hover:bg-muted/50`} href={`/d/${p.token}`}><span className="min-w-0 font-medium break-words">{p.title}</span><span className="text-muted-foreground">{DOCUMENT[p.kind]}, {ANSWER[p.status] ?? p.status}</span></Link></li>)}</ul></Section>
    <Section title="Projects" empty={!o.projects.length && "No project updates yet."}><div className="grid grid-cols-1 gap-3">{o.projects.map((p) => <div key={p.id} className="rounded-lg border bg-card p-4 text-sm"><div className="flex flex-wrap justify-between gap-2"><h3 className="font-medium">{p.title}</h3>{p.status && <span className="text-muted-foreground">{PROJECT_STATUS[p.status as keyof typeof PROJECT_STATUS]}</span>}</div><ul className="mt-3 grid grid-cols-1 gap-3">{p.updates.map((u, i) => <li key={i}><p className="text-xs text-muted-foreground">{date(u.at, tz)}</p><p className="break-words whitespace-pre-wrap">{u.body}</p></li>)}</ul></div>)}</div></Section>
    <Section title="Files" empty={!o.files.length && "No files have been shared with you."}><ul className={list}>{o.files.map((f) => <li key={f.id}><a className={`${row} hover:bg-muted/50`} href={`/api/portal/files/${f.id}`} download><span className="min-w-0 font-medium break-all">{f.name}</span><span className="text-muted-foreground">{fileSize(f.size)}, {date(f.at, tz)}</span></a></li>)}</ul></Section>
    <Section title="Meetings" empty={!o.meetings.length && "No meetings."}><ul className={list}>{o.meetings.map((m) => <li key={m.id} className={row}><span className={m.status === "canceled" ? "line-through" : "font-medium"}>{m.title}</span><span className="text-muted-foreground">{date(m.starts_at, tz, true)} UTC{m.location && (/^https:\/\//.test(m.location) ? <>, <a className="text-primary hover:underline" href={m.location} rel="noopener noreferrer">join</a></> : `, ${m.location}`)}</span></li>)}</ul></Section></>;
}
