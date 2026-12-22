"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import * as A from "@/app/actions/platform";
import Link from "@/components/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ago, date } from "@/lib/format";
import { cellText, REPORT_GROUPS, SCHEDULE, SOURCES, type ReportGroup, type ReportResult, type ReportSpec, type Source } from "@/lib/report-spec";
import { cn } from "@/lib/utils";
import type { Saved } from "@/server/reports";
import { useApp } from "./app-context";
import { ActionButton, FormDialog, opts, RecordForm, Select } from "./form";
import { Bars, Empty, linkClass, Page, Panel, Pill, Tabs } from "./ui";

export type Shown = { spec: ReportSpec; result: ReportResult | null; error?: string };
const query = (o: object) => new URLSearchParams(Object.entries(o).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== "")).toString();
const button = "outline" as const;

/** Bars only when every row can share one scale: one currency and nothing below zero. The table below always has every number. */
function Chart({ r }: { r: ReportResult }) {
  const value = r.columns.find((c) => c.key === r.chart?.value);
  if (!r.chart || !value || r.rows.length < 2 || r.rows.some((x) => Number(x[value.key] ?? 0) < 0) || (value.type === "money" && new Set(r.rows.map((x) => x.currency)).size > 1)) return null;
  return <div className="mb-4 grid gap-2"><p className="text-xs text-muted-foreground">{value.label}{r.rows.length > 10 && ", first 10 rows"}</p><Bars items={r.rows.slice(0, 10).map((x) => ({ label: String(x[r.chart!.label] ?? ""), value: Number(x[value.key] ?? 0), text: cellText(value, x) || "None" }))} /></div>;
}
export function ReportTable({ r }: { r: ReportResult }) {
  if (r.rows.length === 0) return <p className="py-6 text-center text-sm text-muted-foreground">{r.range ? "Nothing in this period." : "Nothing to show."}</p>;
  return <><Chart r={r} /><div className="relative overflow-x-auto"><table className="w-full text-sm [&_td]:py-2 [&_td]:pr-4 [&_th]:py-2 [&_th]:pr-4 [&_th]:font-medium [&_th]:whitespace-nowrap"><thead className="border-b text-muted-foreground"><tr>{r.columns.map((c) => <th key={c.key} scope="col" className={c.type && c.type !== "date" ? "text-right" : "text-left"}>{c.label}</th>)}</tr></thead>
    <tbody className="divide-y">{r.rows.slice(0, 100).map((x, i) => <tr key={i}>{r.columns.map((c, n) => { const text = cellText(c, x); return <td key={c.key} className={cn(c.type && c.type !== "date" && "text-right tabular-nums")}>{n === 0 && x.href ? <Link className={linkClass} href={String(x.href)}>{text || "None"}</Link> : text || <span className="text-muted-foreground" title="Nothing to measure">None</span>}</td>; })}</tr>)}</tbody></table></div>
    {r.rows.length > 100 && <p className="mt-3 text-sm text-muted-foreground">The first 100 of {r.rows.length} rows. Download the CSV for all of them.</p>}</>;
}
function SaveForm({ spec, name, done }: { spec: ReportSpec; name: string; done: () => void }) {
  const router = useRouter(), { ctx } = useApp();
  return <><p className="text-sm text-muted-foreground">Saved for {ctx.businesses.find((b) => b.id === ctx.businessId)?.name ?? "all businesses you can see"}.</p><RecordForm success="Report saved" onDone={(id) => { done(); router.push(`/reports/saved/${id}`); }} submit={(v: object) => A.saveReport({ spec, ...v } as never)} defaults={{ name, shared: false, schedule: "" }} fields={saveFields} /></>;
}
const saveFields = [{ name: "name", label: "Name", required: true }, { name: "schedule", label: "Run by itself", type: "select" as const, options: [{ value: "", label: "No" }, ...opts(SCHEDULE)], hint: "At 7:00 in your time zone. You get a notification here, not an email." }, { name: "shared", label: "Let teammates open it", type: "checkbox" as const, wide: true, hint: "They see it with their own access." }];
export function ReportPanel({ shown, save = true, business }: { shown: Shown; save?: boolean; business?: string }) {
  const [open, setOpen] = useState(false), r = shown.result, q = query({ ...shown.spec, business });
  if (!r) return <Panel title="Report"><p role="alert" className="text-sm">{shown.error}</p></Panel>;
  return <Panel title={r.title} actions={<div className="flex gap-1">{save && <Button size="sm" variant="ghost" aria-label={`Save ${r.title}`} onClick={() => setOpen(true)}>Save</Button>}<Button size="sm" variant="ghost" nativeButton={false} render={<a href={`/api/reports?${q}&format=csv`} download aria-label={`Download ${r.title} as CSV`} />}>CSV</Button><Button size="sm" variant="ghost" nativeButton={false} render={<a href={`/api/reports?${q}&format=pdf`} download aria-label={`Download ${r.title} as PDF`} />}>PDF</Button></div>}>
    <ReportTable r={r} /><p className="mt-4 max-w-3xl text-xs text-muted-foreground">{r.about}</p><FormDialog title="Save report" open={open} onOpenChange={setOpen}><SaveForm spec={shown.spec} name={r.title} done={() => setOpen(false)} /></FormDialog></Panel>;
}

export function RangeForm({ ranges, value, children, keep = {} }: { ranges: Record<string, string>; value: { range: string; from: string; to: string }; children?: React.ReactNode; keep?: Record<string, string> }) {
  const [range, setRange] = useState(value.range);
  return <form method="get" className="flex flex-wrap items-end gap-2 text-sm">{Object.entries(keep).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}{children}
    <label className="grid gap-1">Period<Select name="range" className="w-40" value={range} onChange={(e) => setRange(e.target.value)} options={opts(ranges)} /></label>
    {range === "custom" && <><label className="grid gap-1">From<Input type="date" name="from" required defaultValue={value.from} className="bg-card" /></label><label className="grid gap-1">To<Input type="date" name="to" required defaultValue={value.to} className="bg-card" /></label></>}<Button type="submit" variant={button}>Show</Button></form>;
}
const groupTabs = (groups: ReportGroup[], active: string, q = "") => <Tabs items={[{ label: "Custom reports", href: "/reports", active: active === "custom" }, ...groups.map((g) => ({ label: REPORT_GROUPS[g], href: `/reports/${g}${q}`, active: g === active }))]} />;
export function ReportGroupPage({ group, groups, items, ranges, value }: { group: ReportGroup; groups: ReportGroup[]; items: Shown[]; ranges: Record<string, string>; value: { range: string; from: string; to: string } }) {
  return <Page title={REPORT_GROUPS[group]}>{groupTabs(groups, group, `?${query(value)}`)}<RangeForm key={query(value)} ranges={ranges} value={value} />
    {items.length === 0 ? <Panel><Empty title="No reports you can open">Your role does not include the data these reports use.</Empty></Panel> : <div className="grid grid-cols-1 gap-4">{items.map((x, i) => <ReportPanel key={i} shown={x} />)}</div>}</Page>;
}
type Custom = Extract<ReportSpec, { kind: "custom" }>;
export function ReportsHome({ groups, saved, ranges, custom, shown }: { groups: ReportGroup[]; saved: Saved[]; ranges: Record<string, string>; custom: Custom; shown: Shown }) {
  const { ctx } = useApp(), [source, setSource] = useState<Source>(custom.source), d = SOURCES[source], same = source === custom.source;
  const field = (name: "measure" | "date" | "group" | "split" | "status", label: string, list: Record<string, string>, blank?: string) => (blank && Object.keys(list).length === 0 ? null : <label key={`${source}-${name}`} className="grid gap-1">{label}<Select name={name} className="w-44" defaultValue={same ? custom[name] : undefined} options={[...(blank ? [{ value: "", label: blank }] : []), ...opts(list)]} /></label>);
  return <Page title="Custom reports">{groupTabs(groups, "custom")}
    <Panel title="Build a report"><RangeForm key={query(custom)} ranges={ranges} value={custom} keep={{ kind: "custom" }}><label className="grid gap-1">Count from<Select name="source" className="w-36" value={source} onChange={(e) => setSource(e.target.value as Source)} options={Object.entries(SOURCES).map(([value, s]) => ({ value, label: s.label }))} /></label>
      {field("measure", "Measure", d.measures)}{field("group", "Per", d.groups)}{field("split", "And per", d.groups, "Nothing else")}{field("status", "Only", d.status, "All")}{field("date", "By date", d.dates)}</RangeForm></Panel>
    <ReportPanel key={query(shown.spec)} shown={shown} />
    <Panel title="Saved reports">{saved.length === 0 ? <p className="text-sm text-muted-foreground">Save any report to open it again, share it or have it run by itself.</p> : <ul className="divide-y text-sm">{saved.map((s) => <li key={s.id} className="flex flex-wrap items-center gap-3 py-2.5"><Link className={cn(linkClass, "flex-1")} href={`/reports/saved/${s.id}`}>{s.name}</Link>{s.shared && <Pill>Shared</Pill>}{s.schedule && <Pill>{SCHEDULE[s.schedule]}</Pill>}<span className="text-muted-foreground">{s.created_by === ctx.userId ? "By you" : `By ${s.by}`}</span></li>)}</ul>}</Panel></Page>;
}
export type Run = { id: string; created_at: Date; rows: number };
export function SavedReport({ saved, shown, runs }: { saved: Saved; shown: Shown; runs: Run[] }) {
  const { ctx } = useApp(), router = useRouter(), [open, setOpen] = useState(false), mine = saved.created_by === ctx.userId;
  return <Page title={saved.name} actions={mine && <><Button size="sm" variant="outline" onClick={() => setOpen(true)}>Edit</Button><ActionButton size="sm" variant="ghost" confirm="Delete this saved report and its stored runs? The records it counts stay." run={() => A.deleteReport({ id: saved.id })} onDone={() => router.push("/reports")}>Delete</ActionButton></>}>
    <p className="text-sm text-muted-foreground">{ctx.businesses.find((b) => b.id === saved.business_id)?.name ?? "All businesses you can see"}. {saved.schedule ? `${SCHEDULE[saved.schedule]}, next ${date(saved.next_run_at, ctx.timezone, true)}.` : "Runs when you open it."}{!mine && ` Saved by ${saved.by}.`}</p>
    <ReportPanel shown={shown} save={false} business={saved.business_id ?? "all"} />
    {mine && (saved.schedule || runs.length > 0) && <Panel title="Stored runs">{runs.length === 0 ? <p className="text-sm text-muted-foreground">The first run is stored on its date. The 24 newest are kept.</p> : <ul className="divide-y text-sm">{runs.map((r) => <li key={r.id} className="flex items-center gap-3 py-2"><span className="flex-1">{date(r.created_at, ctx.timezone, true)} <span className="text-muted-foreground">({ago(r.created_at)})</span></span><span className="text-muted-foreground">{r.rows} rows</span><a className={linkClass} download href={`/api/reports?run=${r.id}&format=csv`}>CSV</a><a className={linkClass} download href={`/api/reports?run=${r.id}&format=pdf`}>PDF</a></li>)}</ul>}</Panel>}
    <FormDialog title="Edit report" open={open} onOpenChange={setOpen}><RecordForm success="Saved" onDone={() => setOpen(false)} submit={(v: object) => A.updateReport({ id: saved.id, ...v } as never)} defaults={{ name: saved.name, shared: saved.shared, schedule: saved.schedule ?? "" }} fields={saveFields} /></FormDialog></Page>;
}
