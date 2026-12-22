"use client";
import { ArrowDown, ArrowUp, Eye, EyeOff, SlidersHorizontal } from "lucide-react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { toast } from "sonner";
import { savePreference } from "@/app/actions/crm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Revenue } from "@/server/sales/billing";
import type { Dashboard } from "@/server/crm/dashboard";
import { money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useApp } from "./app-context";
import { named, Select } from "./form";
import { Page, Panel } from "./ui";

export type Layout = { order: string[]; hidden: string[] };
type Range = { key: string; from: string; to: string };
const short = (d: string) => new Date(`${d}T00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const axis = { stroke: "var(--muted-foreground)", fontSize: 11, tickLine: false, axisLine: false } as const;
const tip = { contentStyle: { background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, color: "var(--popover-foreground)" }, itemStyle: { color: "var(--popover-foreground)" } };
const None = ({ children }: { children: React.ReactNode }) => <p className="py-8 text-center text-sm text-muted-foreground">{children}</p>;

/** Horizontal bars in plain HTML: every value is a visible label, so the chart is also its own table. */
function Bars({ items }: { items: { label: string; value: number; text: string; href?: string; note?: string }[] }) {
  const max = Math.max(...items.map((i) => i.value), 1);
  return <ul className="grid gap-2 text-sm">{items.map((i, n) => <li key={n} className="grid grid-cols-[minmax(6rem,10rem)_1fr_auto] items-center gap-3"><span className="truncate" title={i.label}>{i.href ? <Link className="hover:underline" href={i.href}>{i.label}</Link> : i.label}</span>
    <span aria-hidden className="h-3"><span className="block h-full rounded-r bg-chart-1" style={{ width: i.value ? `${Math.max((i.value / max) * 100, 1)}%` : 0 }} /></span><span className="text-right tabular-nums">{i.text}{i.note && <span className="text-muted-foreground"> {i.note}</span>}</span></li>)}</ul>;
}
function Stat({ label, value, href, hint }: { label: string; value: React.ReactNode; href?: string; hint?: string }) {
  const body = <><span className="text-xs text-muted-foreground">{label}</span><span className="text-xl font-semibold tracking-tight tabular-nums">{value}</span>{hint && <span className="text-xs text-muted-foreground">{hint}</span>}</>;
  const cls = "grid content-start gap-0.5 bg-card p-3";
  return href ? <Link href={href} className={cn(cls, "outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset")}>{body}</Link> : <div className={cls}>{body}</div>;
}

export function DashboardView({ data: d, revenue: rev, range, ranges, layout, pipelineId, name }: { data: Dashboard; revenue: Revenue | null; range: Range; ranges: Record<string, string>; layout: Layout; pipelineId?: string; name: string }) {
  const { pipelines } = useApp();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [state, setState] = useState(layout);
  const go = (o: Record<string, string>) => router.push(`/dashboard?${new URLSearchParams({ range: range.key, ...(range.key === "custom" ? { from: range.from, to: range.to } : {}), ...(pipelineId ? { pipeline: pipelineId } : {}), ...o })}`);
  const sum = (k: "pipeline" | "weighted" | "won" | "avg_won") => d.money.filter((m) => m[k] > 0).map((m) => <span key={m.currency} className="block">{money(m[k], m.currency)}</span>);
  const cash = (k: "collected" | "outstanding" | "overdue" | "recurring") => (rev?.money ?? []).filter((m) => m[k] !== 0).map((m) => <span key={m.currency} className="block">{money(m[k], m.currency)}</span>);
  const orNone = (l: React.ReactNode[]) => (l.length ? l : "None");
  const c = d.counts, closed = c.won + c.lost, days = `from=${range.from}&to=${range.to}`;
  const currencies = [...new Set(d.wonOverTime.map((w) => w.currency))];

  const widgets: Record<string, { title: string; wide?: boolean; body: React.ReactNode }> = {
    metrics: { title: "Key metrics", wide: true, body: (
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-3 xl:grid-cols-6">
        <Stat label="Contacts" value={c.contacts.toLocaleString("en-US")} href="/contacts" /><Stat label="New leads" value={c.new_leads} href={`/leads?${days}`} hint="in this period" /><Stat label="Qualified leads" value={c.qualified} href="/leads?status=qualified" hint="now" />
        <Stat label="Open deals" value={c.open_deals} href="/deals?status=open" /><Stat label="Pipeline value" value={orNone(sum("pipeline"))} href="/deals?status=open&sort=value" hint="one-time, open deals" /><Stat label="Weighted pipeline" value={orNone(sum("weighted"))} href="/pipelines?view=forecast" hint="by stage probability" />
        <Stat label="Deals won" value={c.won} href={`/deals?status=won&${days}`} hint="in this period" /><Stat label="Deals lost" value={c.lost} href={`/deals?status=lost&${days}`} hint="in this period" /><Stat label="Conversion rate" value={closed ? `${Math.round((c.won / closed) * 100)}%` : "No closed deals"} href={`/deals?status=closed&${days}`} hint={closed ? `${c.won} won of ${closed} closed` : undefined} />
        <Stat label="Signed deal value" value={orNone(sum("won"))} href={`/deals?status=won&${days}`} hint="signed, not collected" /><Stat label="Average won deal" value={orNone(sum("avg_won"))} href={`/deals?status=won&${days}`} /><Stat label="Average sales cycle" value={d.avgCycleDays === null ? "No won deals" : `${Math.round(d.avgCycleDays)} days`} />
      </div>) },
    attention: { title: "Needs attention", wide: true, body: (
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border lg:grid-cols-4"><Stat label="Overdue tasks" value={c.overdue_tasks} href="/tasks?view=overdue" /><Stat label="Follow-ups due" value={c.follow_up} href="/contacts?follow_up=due" /><Stat label="Stalled deals" value={c.stalled} href="/deals?stalled=1" /><Stat label="Deals without a next action" value={c.no_action} href="/deals?no_action=1" /></div>) },
    leads: { title: "New leads over time", body: d.leadsOverTime.every((x) => !x.n) ? <None>No leads were created in this period.</None> : (
      <ResponsiveContainer width="100%" height={220}><LineChart data={d.leadsOverTime} margin={{ left: -20, right: 8, top: 8 }}><CartesianGrid vertical={false} stroke="var(--border)" /><XAxis dataKey="day" tickFormatter={short} minTickGap={32} {...axis} /><YAxis allowDecimals={false} {...axis} />
        <Tooltip {...tip} labelFormatter={(v) => short(String(v))} /><Line name="New leads" type="linear" dataKey="n" stroke="var(--chart-1)" strokeWidth={2} dot={d.leadsOverTime.length === 1} activeDot={{ r: 4 }} isAnimationActive={false} /></LineChart></ResponsiveContainer>) },
    won: { title: "Signed deal value over time", body: currencies.length === 0 ? <None>No deals were won in this period.</None> : (
      <div className="grid gap-3">{currencies.map((cur) => <div key={cur}><p className="mb-1 text-xs text-muted-foreground">{cur}</p><ResponsiveContainer width="100%" height={currencies.length > 1 ? 120 : 200}><BarChart data={d.wonOverTime.filter((w) => w.currency === cur)} margin={{ left: 0, right: 8, top: 4 }}><CartesianGrid vertical={false} stroke="var(--border)" /><XAxis dataKey="day" tickFormatter={short} minTickGap={24} {...axis} />
        <YAxis tickFormatter={(v) => money(Number(v), cur, true)} width={56} tickCount={3} {...axis} /><Tooltip {...tip} cursor={{ fill: "var(--muted)" }} labelFormatter={(v) => short(String(v))} formatter={(v) => [money(Number(v), cur), "Signed"]} /><Bar dataKey="minor" fill="var(--chart-1)" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} /></BarChart></ResponsiveContainer></div>)}</div>) },
    stages: { title: "Open deals by stage", body: d.stages.length === 0 ? <None>No open deals.</None> : <Bars items={d.stages.map((s) => ({ label: s.stage, value: s.n, text: String(s.n), note: s.pipeline }))} /> },
    funnel: { title: "Sales funnel", body: <><Select aria-label="Funnel pipeline" className="mb-3 w-auto" value={pipelineId} onChange={(e) => go({ pipeline: e.target.value })} options={named(pipelines)} />{(d.funnel[0]?.reached ?? 0) === 0 ? <None>No deals were created in this pipeline in this period.</None> : <><Bars items={d.funnel.map((f) => ({ label: f.stage, value: f.reached, text: String(f.reached), note: `${Math.round((f.reached / d.funnel[0].reached) * 100)}%` }))} /><p className="mt-3 text-xs text-muted-foreground">Deals created in this period that reached each stage or a later one.</p></>}</> },
    business: { title: "Signed deal value by business", body: d.byBusiness.length === 0 ? <None>No deals were won in this period.</None> : <div className="grid gap-4">{[...new Set(d.byBusiness.map((b) => b.currency))].map((cur) => <Bars key={cur} items={d.byBusiness.filter((b) => b.currency === cur).map((b) => ({ label: b.business, value: b.minor, text: money(b.minor, cur) }))} />)}</div> },
    sources: { title: "Lead sources", body: d.sources.length === 0 ? <None>No contacts were created in this period.</None> : <Bars items={d.sources.map((s) => ({ label: s.source, value: s.leads, text: String(s.leads), note: s.won ? `(${s.won} won)` : undefined }))} /> },
    cycle: { title: "Sales cycle length", body: d.cycle.length === 0 ? <None>No deals were won in this period.</None> : <Bars items={d.cycle.map((x) => ({ label: x.bucket, value: x.n, text: `${x.n} deals` }))} /> },
...(rev ? { revenue: { title: "Money", wide: true, body: (
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border lg:grid-cols-6">
        <Stat label="Collected" value={orNone(cash("collected"))} href={`/payments?${days}`} hint="payments less refunds, in this period" /><Stat label="Outstanding" value={orNone(cash("outstanding"))} href="/invoices?state=open" hint="issued and unpaid, now" /><Stat label="Overdue" value={orNone(cash("overdue"))} href="/invoices?state=overdue" hint="part of outstanding" />
        <Stat label="Recurring" value={orNone(cash("recurring"))} href="/subscriptions" hint="active subscriptions, per month" /><Stat label="Renewals" value={rev.renewals} href="/subscriptions" hint="in the next 30 days" /><Stat label="Churn" value={rev.started ? `${Math.round((rev.canceled / rev.started) * 100)}%` : "No subscriptions"} href="/subscriptions" hint={rev.started ? `${rev.canceled} of ${rev.started} canceled in this period` : undefined} /></div>) } } : {}),
  };
  const known = Object.keys(widgets).sort((a, b) => Number(b === "metrics" || b === "revenue") - Number(a === "metrics" || a === "revenue")), order = [...state.order.filter((k) => k in widgets), ...known.filter((k) => !state.order.includes(k))];
  const update = (next: Layout) => { setState(next); void savePreference({ key: "dashboard", value: next }).then((r) => { if (!r.ok) toast.error(r.error); }); };
  const shift = (k: string, by: number) => { const l = [...order], i = l.indexOf(k), j = i + by; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; update({ ...state, order: l }); };
  return (
    <Page title={name} actions={<>
      <Select aria-label="Date range" className="w-auto" value={range.key} onChange={(e) => go({ range: e.target.value, ...(e.target.value === "custom" ? { from: range.from, to: range.to } : {}) })} options={Object.entries(ranges).map(([value, label]) => ({ value, label }))} />
      {range.key === "custom" && <><Input type="date" aria-label="From" className="w-36 bg-card" value={range.from} max={range.to} onChange={(e) => e.target.value && go({ range: "custom", from: e.target.value, to: range.to })} /><Input type="date" aria-label="To" className="w-36 bg-card" value={range.to} min={range.from} onChange={(e) => e.target.value && go({ range: "custom", from: range.from, to: e.target.value })} /></>}
      <Button variant={editing ? "default" : "outline"} size="sm" onClick={() => setEditing(!editing)}><SlidersHorizontal />{editing ? "Done" : "Customize"}</Button></>}>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {order.filter((k) => editing || !state.hidden.includes(k)).map((k) => { const w = widgets[k], off = state.hidden.includes(k); return (
          <div key={k} className={cn(w.wide && "lg:col-span-2", off && "opacity-50")}>
            {editing && <div className="mb-1 flex items-center gap-1 text-sm">{w.title}<Button variant="ghost" size="icon-sm" className="ml-auto" aria-label={`Move ${w.title} up`} onClick={() => shift(k, -1)}><ArrowUp /></Button><Button variant="ghost" size="icon-sm" aria-label={`Move ${w.title} down`} onClick={() => shift(k, 1)}><ArrowDown /></Button>
              <Button variant="ghost" size="icon-sm" aria-label={`${off ? "Show" : "Hide"} ${w.title}`} onClick={() => update({ order, hidden: off ? state.hidden.filter((x) => x !== k) : [...state.hidden, k] })}>{off ? <EyeOff /> : <Eye />}</Button></div>}
            {w.wide ? w.body : <Panel title={w.title}>{w.body}</Panel>}
          </div>); })}
      </div>
    </Page>
  );
}
