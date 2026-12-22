import type { Metadata } from "next";
import Link from "@/components/link";
import { Page } from "@/components/crm/ui";
import { fromLocal, toLocal, today } from "@/lib/format";
import { cn } from "@/lib/utils";
import { listMeetings } from "@/server/comms/meetings";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Calendar" };
const add = (d: string, n: number) => new Date(Date.parse(`${d}T00:00Z`) + n * 864e5).toISOString().slice(0, 10);
export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const [ctx, p] = [await requireContext("tasks.read"), await searchParams], now = today(ctx.timezone);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(p.month ?? "") ? p.month! : now.slice(0, 7), first = `${month}-01`;
  const start = add(first, -((new Date(`${first}T00:00Z`).getUTCDay() + 6) % 7)), days = Array.from({ length: 42 }, (_, i) => add(start, i));
  const items = await withUser(ctx.userId, (tx) => listMeetings(tx, ctx, fromLocal(`${start}T00:00`, ctx.timezone), fromLocal(`${add(start, 42)}T00:00`, ctx.timezone)));
  const by = Map.groupBy(items.filter((m) => m.status !== "canceled"), (m) => toLocal(m.starts_at, ctx.timezone).slice(0, 10));
  const nav = "rounded-md border bg-card px-2.5 py-1 text-sm hover:bg-muted";
  return (
    <Page title={new Date(`${first}T00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })} actions={<><Link className={nav} href={`?month=${add(first, -1).slice(0, 7)}`}>Previous</Link><Link className={nav} href="/calendar">Today</Link><Link className={nav} href={`?month=${add(first, 31).slice(0, 7)}`}>Next</Link></>}>
      <div className="overflow-x-auto"><div className="grid min-w-[44rem] grid-cols-7 gap-px overflow-hidden rounded-lg border bg-border text-xs">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="bg-card px-2 py-1.5 font-medium text-muted-foreground">{d}</div>)}
        {days.map((d) => <div key={d} className={cn("grid min-h-24 content-start gap-1 bg-card p-1.5", !d.startsWith(month) && "bg-muted/60 text-muted-foreground")}><time dateTime={d} aria-current={d === now ? "date" : undefined} className={cn("justify-self-start px-1", d === now && "rounded bg-primary font-medium text-primary-foreground")}>{Number(d.slice(8))}</time>
          {(by.get(d) ?? []).map((m) => <Link key={m.id} href={m.contact_id ? `/contacts/${m.contact_id}` : "/meetings"} title={m.title} className="truncate rounded border-l-2 bg-muted px-1 py-0.5 text-foreground hover:underline" style={{ borderColor: ctx.businesses.find((b) => b.id === m.business_id)?.color }}>{toLocal(m.starts_at, ctx.timezone).slice(11)} {m.title}</Link>)}</div>)}
      </div></div>
    </Page>
  );
}
