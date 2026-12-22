import type { Metadata } from "next";
import Link from "@/components/link";
import { TaskList } from "@/components/crm/record-page";
import { linkClass, Page, Panel } from "@/components/crm/ui";
import { ago, date, money } from "@/lib/format";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listContacts } from "@/server/crm/contacts";
import { listThreads } from "@/server/comms/email";
import { listMeetings } from "@/server/comms/meetings";
import { listDeals, listTasks, type DealRow } from "@/server/crm/records";

export const metadata: Metadata = { title: "My Day" };
export default async function MyDay() {
  const ctx = await requireContext();
  const can = (p: string) => ctx.permissions.includes(p);
  const d = await withUser(ctx.userId, async (tx) => ({
    tasks: can("tasks.read") ? (await listTasks(tx, ctx, { view: "today", assignee: "me", size: "50" })).rows : [],
    followUps: can("contacts.read") ? (await listContacts(tx, ctx, { follow_up: "due", sort: "follow_up", dir: "asc" })).rows : [],
    noAction: can("deals.read") ? (await listDeals(tx, ctx, { no_action: "1", sort: "value" })).rows : [],
    stalled: can("deals.read") ? (await listDeals(tx, ctx, { stalled: "1", sort: "value" })).rows : [],
    closing: can("deals.read") ? (await listDeals(tx, ctx, { status: "open", sort: "close", dir: "asc" })).rows : [],
    replies: can("email.read") ? await listThreads(tx, ctx) : [],
    // eslint-disable-next-line react-hooks/purity -- rendered per request
    meetings: can("tasks.read") ? (await listMeetings(tx, ctx, new Date(), new Date(Date.now() + 864e5))).filter((m) => m.status === "scheduled") : [],
  }));
  // eslint-disable-next-line react-hooks/purity -- rendered per request
  const soon = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 10);
  const deals = (title: string, list: DealRow[], detail: (x: DealRow) => string, empty: string) => (
    <Panel title={title}>{list.length === 0 ? <p className="text-sm text-muted-foreground">{empty}</p> : <ul className="grid gap-2 text-sm">{list.slice(0, 8).map((x) => <li key={x.id} className="flex items-baseline gap-3"><Link className={`${linkClass} min-w-0 truncate`} href={`/deals/${x.id}`}>{x.title}</Link><span className="shrink-0 text-xs text-muted-foreground">{detail(x)}</span><span className="ml-auto shrink-0 tabular-nums">{money(x.value_minor, x.currency)}</span></li>)}</ul>}</Panel>);
  return (
    <Page title="My Day">
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title="Overdue and due today"><TaskList tasks={d.tasks} link={ctx.businessId ? { business_id: ctx.businessId } : {}} showLinks /></Panel>
        <Panel title="Follow-ups due">{d.followUps.length === 0 ? <p className="text-sm text-muted-foreground">No follow-ups are due.</p> : <ul className="grid gap-2 text-sm">{d.followUps.slice(0, 10).map((c) => <li key={c.id} className="flex items-baseline gap-3"><Link className={linkClass} href={`/contacts/${c.id}`}>{c.full_name || c.primary_email}</Link><span className="truncate text-xs text-muted-foreground">{c.company_name}</span><span className="ml-auto shrink-0 text-xs text-muted-foreground">Due {date(c.next_follow_up_at, ctx.timezone)}</span></li>)}</ul>}</Panel>
        <Panel title="Meetings in the next 24 hours">{d.meetings.length === 0 ? <p className="text-sm text-muted-foreground">No meetings.</p> : <ul className="grid gap-2 text-sm">{d.meetings.map((m) => <li key={m.id} className="flex gap-3"><Link className={linkClass} href="/meetings">{m.title}</Link><span className="ml-auto text-xs text-muted-foreground">{date(m.starts_at, ctx.timezone, true)}</span></li>)}</ul>}</Panel>
        <Panel title="Emails waiting for your reply">{d.replies.length === 0 ? <p className="text-sm text-muted-foreground">Nothing is waiting.</p> : <ul className="grid gap-2 text-sm">{d.replies.slice(0, 8).map((t) => <li key={t.id} className="flex gap-3"><Link className={`${linkClass} min-w-0 truncate`} href={`/inbox?thread=${t.id}`}>{t.contact_name}: {t.subject}</Link><span className="ml-auto shrink-0 text-xs text-muted-foreground">{ago(t.last_message_at)}</span></li>)}</ul>}</Panel>
        {deals("Deals without a next action", d.noAction, (x) => x.stage_name, "Every open deal has a next action.")}
        {deals("Closing within 14 days", d.closing.filter((x) => x.expected_close_on && x.expected_close_on <= soon), (x) => date(x.expected_close_on, ctx.timezone), "No open deals are due to close.")}
        {deals("Stalled deals", d.stalled, (x) => `last active ${ago(x.last_activity_at)}`, "No stalled deals.")}
        <Panel title="Not connected yet"><p className="text-sm text-muted-foreground">Proposals, unpaid invoices, renewals and AI recommendations appear here once those modules are built. See ROADMAP.md.</p></Panel>
      </div>
    </Page>
  );
}
