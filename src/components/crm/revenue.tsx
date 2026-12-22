"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import * as A from "@/app/actions/revenue";
import Link from "@/components/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EMPLOYEE_RANGES } from "@/lib/constants";
import { advice, FINDING_STATE, implication, type Finding } from "@/lib/findings";
import { date, money } from "@/lib/format";
import { band, CATEGORIES, type Factor, type ScoringConfig } from "@/lib/scoring";
import type { AssessmentRow } from "@/server/revenue/assess";
import type { Recommendation, ScoreRow } from "@/server/revenue/leads";
import type { Campaign, Prospect } from "@/server/revenue/research";
import { useApp, useCan } from "./app-context";
import { ActionButton, FormDialog, named, opts, RecordForm, Select } from "./form";
import { Empty, ExternalLink, Facts, linkClass, Page, Panel, Pill, Tabs } from "./ui";

const usd = (micros: number) => `$${(micros / 1e6).toFixed(2)}`;
const KIND = { site: "Website check", visiscan: "VisiScan" } as const, STATUS: Record<string, string> = { queued: "Waiting", running: "Running", needs_confirmation: "Needs confirmation", completed: "Completed", failed: "Failed" };
const SOURCE = { list: "Pasted list", crm: "Companies in this CRM", dataforseo: "DataForSEO" } as const;
/** Refreshes the page while background work is running. */
function useLive(on: boolean) { const router = useRouter(); useEffect(() => { if (!on) return; const t = setInterval(() => router.refresh(), 3000); return () => clearInterval(t); }, [on, router]); }
const busy = (s: string | null) => s === "queued" || s === "running";

export function Campaigns({ items, live }: { items: Campaign[]; live: boolean }) {
  const { ctx } = useApp(), can = useCan("research.write"), router = useRouter(), [open, setOpen] = useState(false);
  useLive(items.some((c) => busy(c.status)));
  return (
    <Page title="Lead discovery" count={items.length} actions={can && <Button size="sm" onClick={() => setOpen(true)}>New research</Button>}>
      <Panel>{items.length === 0 ? <Empty title="No research yet">Paste a list of websites, use companies you already have, or search a business directory.</Empty> : <ul className="divide-y text-sm">{items.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-3 py-2.5"><div className="min-w-0 flex-1"><Link className={linkClass} href={`/research/${c.id}`}>{c.name}</Link><p className="text-muted-foreground">{SOURCE[c.provider]}, {date(c.created_at, ctx.timezone)}</p></div><span className="tabular-nums">{c.prospects} found</span><Pill>{STATUS[c.status]}</Pill></li>)}</ul>}</Panel>
      <FormDialog title="New research" open={open} onOpenChange={setOpen}><RecordForm submitLabel="Start research" submit={A.createCampaign} onDone={(id) => router.push(`/research/${id}`)}
        defaults={{ name: "", business_id: ctx.businessId ?? ctx.businesses[0]?.id ?? "", provider: "list", list: "", industry: "", country: "", city: "", size: "", max_prospects: 25, budget: "0", target_service: "", est_value: "", currency: ctx.businesses[0]?.currency ?? "USD" }}
        fields={(v) => [{ name: "name", label: "Name", required: true }, { name: "business_id", label: "Business", type: "select", options: named(ctx.businesses) },
          { name: "provider", label: "Source", type: "select", options: opts(SOURCE), hint: v.provider === "dataforseo" ? (live ? "Paid. One search is sent per research." : "Unavailable until a DataForSEO login is saved on the Integrations page.") : undefined }, { name: "max_prospects", label: "Most prospects", type: "number" },
          ...(v.provider === "list" ? [{ name: "list", label: "Websites", type: "textarea" as const, required: true, hint: "One per line, as a website or as name, website." }] : [
            { name: "industry", label: "Industry or business type" }, { name: "country", label: "Country", hint: v.provider === "dataforseo" ? "Two-letter code, such as US" : undefined }, { name: "city", label: "City" }]),
          ...(v.provider === "crm" ? [{ name: "size", label: "Company size", type: "select" as const, options: [{ value: "", label: "Any" }, ...EMPLOYEE_RANGES.map((x) => ({ value: x, label: x }))] }] : []),
          ...(v.provider === "dataforseo" ? [{ name: "budget", label: "Budget in US dollars", hint: "The search is refused if it could cost more." }] : []),
          { name: "target_service", label: "Service to offer" }, { name: "est_value", label: "Estimated deal value", hint: "Your estimate. It is labeled as one." }, { name: "currency", label: "Currency", type: "select", options: [...new Set(ctx.businesses.map((b) => b.currency))].map((c) => ({ value: c, label: c })) }]} /></FormDialog>
    </Page>
  );
}

export function CampaignView({ c, items, pipelines, visi }: { c: Campaign; items: Prospect[]; pipelines: { id: string; name: string }[]; visi: boolean }) {
  const { ctx } = useApp(), can = useCan("research.write"), [sel, setSel] = useState<string[]>([]), [pipe, setPipe] = useState(pipelines[0]?.id ?? ""), [open, setOpen] = useState("");
  useLive(busy(c.status) || items.some((p) => busy(p.scan_status)));
  const free = items.filter((p) => ["new", "researched"].includes(p.status)), chosen = sel.filter((id) => free.some((p) => p.id === id)), done = () => setSel([]);
  return (
    <Page title={c.name} count={items.length} actions={<Pill>{STATUS[c.status]}</Pill>}>
      {c.error && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-2 text-sm text-destructive">{c.error}</p>}
      <p className="text-sm text-muted-foreground">{SOURCE[c.provider]}. {c.provider === "dataforseo" && `Spent ${usd(c.spent_micros)} of ${usd(c.budget_micros)}. `}{c.est_value_minor ? `Estimated deal value: ${money(c.est_value_minor, c.currency)}, entered by your team. ` : ""}Scores rank who to look at first. They are not a chance of buying.</p>
      {can && free.length > 0 && <div className="flex flex-wrap items-center gap-2 text-sm"><Button size="sm" variant="outline" onClick={() => setSel(chosen.length === free.length ? [] : free.map((p) => p.id))}>{chosen.length === free.length ? "Clear selection" : "Select all"}</Button><span>{chosen.length} selected</span>
        <Select aria-label="Pipeline" className="w-52" value={pipe} onChange={(e) => setPipe(e.target.value)} options={named(pipelines)} />
        <ActionButton size="sm" disabled={!chosen.length || !pipe} success="Added to the CRM" confirm={`Create a company, a deal and a review task for ${chosen.length} prospect${chosen.length === 1 ? "" : "s"}?`} onDone={done} run={() => A.acceptProspects({ ids: chosen, pipeline_id: pipe })}>Add to pipeline</ActionButton>
        <ActionButton size="sm" variant="outline" disabled={!chosen.length || !visi} title={visi ? undefined : "Save a VisiScan key on the Integrations page first"} confirm={`Run VisiScan for ${chosen.length} website${chosen.length === 1 ? "" : "s"}? This uses your VisiScan quota.`} onDone={done} run={() => A.scanProspects({ ids: chosen })}>Check AI visibility</ActionButton>
        <ActionButton size="sm" variant="ghost" disabled={!chosen.length} onDone={done} run={() => A.dismissProspects({ ids: chosen })}>Dismiss</ActionButton></div>}
      <div className="overflow-x-auto rounded-lg border bg-card">{items.length === 0 ? <Empty title={busy(c.status) ? "Looking for businesses" : "Nothing found"} /> : <table className="w-full text-sm"><thead className="border-b text-left text-muted-foreground"><tr>{["", "Business", "Location", "Public contact", "Website check", "AI visibility", "Score", "Suggested service", "Status"].map((h, i) => <th key={i} className="px-3 py-2 font-medium whitespace-nowrap">{h || <span className="sr-only">Select</span>}</th>)}</tr></thead>
        <tbody className="divide-y">{items.map((p) => { const g = p.findings?.filter((f) => f.state === "not_seen").length; return [<tr key={p.id} className="align-top">
          <td className="px-3 py-2.5">{can && free.includes(p) && <input type="checkbox" className="size-4 accent-primary" aria-label={`Select ${p.name}`} checked={sel.includes(p.id)} onChange={(e) => setSel(e.target.checked ? [...sel, p.id] : sel.filter((x) => x !== p.id))} />}</td>
          <td className="px-3 py-2.5"><button className={linkClass} aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? "" : p.id)}>{p.name}</button><span className="block"><ExternalLink href={p.website} /></span>{p.industry && <span className="block text-muted-foreground">{p.industry}</span>}{p.already_known && <span className="block text-muted-foreground">Already in the CRM</span>}</td>
          <td className="px-3 py-2.5">{[p.city, p.region, p.country].filter(Boolean).join(", ") || "Unknown"}</td><td className="px-3 py-2.5">{[p.email, p.phone].filter(Boolean).map((x) => <span key={x} className="block">{x}</span>)}{!p.email && !p.phone && "None found"}</td>
          <td className="px-3 py-2.5">{p.findings ? `${g} not seen` : p.note ?? "Waiting"}</td><td className="px-3 py-2.5 tabular-nums">{p.visibility_score ?? (p.scan_status ? STATUS[p.scan_status] : "Not checked")}</td><td className="px-3 py-2.5 tabular-nums">{p.score ?? "None"}</td>
          <td className="px-3 py-2.5">{p.suggested_service ?? "No evidence yet"}</td><td className="px-3 py-2.5 whitespace-nowrap">{p.status === "accepted" && p.company_id ? <Link className={linkClass} href={`/companies/${p.company_id}`}>Added</Link> : p.status === "dismissed" ? "Dismissed" : p.researched_at ? date(p.researched_at, ctx.timezone) : "Waiting"}</td></tr>,
          open === p.id && <tr key={`${p.id}-d`}><td /><td colSpan={8} className="px-3 pt-1 pb-4"><div className="grid gap-4 lg:grid-cols-2"><div><h3 className="mb-2 font-medium">Evidence</h3>{p.findings ? <Findings items={p.findings} short /> : <p className="text-muted-foreground">{p.note ?? "Not checked yet."}</p>}</div><div><h3 className="mb-2 font-medium">Score</h3><Factors items={p.factors} /></div></div></td></tr>]; })}</tbody></table>}</div>
    </Page>
  );
}
function Findings({ items, short }: { items: Finding[]; short?: boolean }) {
  const order = { not_seen: 0, unknown: 1, seen: 2 };
  return <ul className="divide-y text-sm">{[...items].sort((a, b) => order[a.state] - order[b.state]).map((f) => <li key={f.key} className="grid gap-1 py-2"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{f.label}</span><Pill>{f.key.startsWith("visiscan:") && f.state === "not_seen" ? "Improvement" : FINDING_STATE[f.state]}</Pill></div><p className="break-words text-muted-foreground">{f.evidence}</p>{!short && f.state === "not_seen" && <>{implication(f) && <p>{implication(f)}</p>}{advice(f) && <p>Suggestion: {advice(f)}</p>}</>}</li>)}</ul>;
}
function Factors({ items }: { items: Factor[] }) {
  const unknown = items.filter((f) => f.state === "unknown").reduce((n, f) => n + f.max, 0);
  return <div className="grid grid-cols-1 gap-3 text-sm">{Object.entries(CATEGORIES).map(([k, label]) => { const l = items.filter((f) => f.category === k); return l.length > 0 && <div key={k}><p className="flex justify-between font-medium"><span>{label}</span><span className="tabular-nums">{+l.reduce((n, f) => n + f.points, 0).toFixed(1)} of {+l.reduce((n, f) => n + f.max, 0).toFixed(1)}</span></p><ul>{l.map((f) => <li key={f.key} className="flex justify-between gap-3 text-muted-foreground"><span>{f.label}. {f.evidence}</span><span className="shrink-0 tabular-nums">{f.state === "unknown" ? "Unknown" : `+${f.points}`}</span></li>)}</ul></div>; })}{unknown > 0 && <p className="text-muted-foreground">{+unknown.toFixed(1)} points depend on facts that are not known yet.</p>}</div>;
}

export function Audits({ items, visi }: { items: AssessmentRow[]; visi: boolean }) {
  const { ctx } = useApp(), can = useCan("research.write"), router = useRouter(), [open, setOpen] = useState(false);
  useLive(items.some((a) => busy(a.status)));
  return (
    <Page title="Website audits" count={items.length} actions={can && <Button size="sm" onClick={() => setOpen(true)}>New audit</Button>}>
      <Panel>{items.length === 0 ? <Empty title="No audits yet">Check a company&apos;s first page, or measure how AI assistants describe it with VisiScan.</Empty> : <AuditList items={items} />}</Panel>
      <FormDialog title="New audit" open={open} onOpenChange={setOpen}><RecordForm submitLabel="Start audit" submit={(v: { company_id: string; business_id: string; kind: "site" }) => A.runAssessments({ company_ids: [v.company_id], business_id: v.business_id, kind: v.kind })} onDone={(id) => router.push(`/audits/${id}`)} defaults={{ company_id: "", business_id: ctx.businessId ?? ctx.businesses[0]?.id ?? "", kind: "site" }}
        fields={[{ name: "company_id", label: "Company", type: "company", required: true }, { name: "business_id", label: "Business", type: "select", options: named(ctx.businesses), hint: "Reports use this business's name and color." }, { name: "kind", label: "Type", type: "select", options: [{ value: "site", label: "Website check (free)" }, ...(visi ? [{ value: "visiscan", label: "VisiScan" }] : [])], hint: visi ? undefined : "VisiScan is unavailable until a key is saved on the Integrations page." }]} /></FormDialog>
    </Page>
  );
}
function AuditList({ items }: { items: AssessmentRow[] }) {
  const { ctx } = useApp();
  return <ul className="divide-y text-sm">{items.map((a) => <li key={a.id} className="flex flex-wrap items-center gap-3 py-2.5"><div className="min-w-0 flex-1"><Link className={linkClass} href={`/audits/${a.id}`}>{a.name}</Link><p className="truncate text-muted-foreground">{KIND[a.kind]}, {date(a.created_at, ctx.timezone)}</p></div>{a.status === "completed" && <span className="text-muted-foreground tabular-nums">{a.kind === "visiscan" ? `Visibility ${a.visibility_score ?? "not measured"}` : `${a.findings.filter((f) => f.state === "not_seen").length} not seen`}</span>}<Pill>{STATUS[a.status]}</Pill></li>)}</ul>;
}
export function CompanyAudits({ items, company, schedules, visi }: { items: AssessmentRow[]; company: string; schedules: { kind: string; business_id: string; every_days: number }[]; visi: boolean }) {
  const { ctx } = useApp(), can = useCan("research.write"), business = ctx.businessId ?? ctx.businesses[0]?.id ?? "";
  useLive(items.some((a) => busy(a.status)));
  return <Panel title="Website audits"><div className="grid grid-cols-1 gap-3 text-sm">{items.length === 0 ? <p className="text-muted-foreground">Not audited yet.</p> : <AuditList items={items.slice(0, 5)} />}
    {can && business && <><div className="flex flex-wrap gap-2"><ActionButton size="sm" variant="outline" run={() => A.runAssessments({ company_ids: [company], business_id: business, kind: "site" })}>Check website</ActionButton>{visi && <ActionButton size="sm" variant="outline" confirm="Run VisiScan? This uses your VisiScan quota." run={() => A.runAssessments({ company_ids: [company], business_id: business, kind: "visiscan" })}>Run VisiScan</ActionButton>}</div>
      {(["site", ...(visi ? ["visiscan"] : [])] as ("site" | "visiscan")[]).map((k) => { const s = schedules.find((x) => x.kind === k && x.business_id === business); return <label key={k} className="flex items-center justify-between gap-2">Repeat {k === "site" ? "website check" : "VisiScan"}<Select className="w-36" value={String(s?.every_days ?? 0)} onChange={(e) => void A.setSchedule({ company_id: company, business_id: business, kind: k, every_days: Number(e.target.value) })} options={[...new Set([0, 7, 30, 90, s?.every_days ?? 0])].map((d) => ({ value: String(d), label: d ? `Every ${d} days` : "Never" }))} /></label>; })}</>}</div></Panel>;
}
export function AuditView({ a, previous, ai }: { a: AssessmentRow; previous: AssessmentRow | null; ai: boolean }) {
  const { ctx } = useApp(), can = useCan("research.write"), sell = useCan("proposals.write"), router = useRouter(), p = a.confirmation;
  useLive(busy(a.status));
  const changed = previous ? a.findings.flatMap((f) => { const o = previous.findings.find((x) => x.key === f.key); return o && o.state !== f.state ? [`${f.label}: ${FINDING_STATE[o.state].toLowerCase()} before, ${FINDING_STATE[f.state].toLowerCase()} now`] : []; }) : [];
  const delta = (x: number | null, y?: number | null) => (x === null ? "Not measured" : y == null ? String(x) : `${x} (${y} before)`), done = a.status === "completed";
  return (
    <Page title={a.name} actions={<><Pill>{STATUS[a.status]}</Pill>{done && <Button size="sm" variant="outline" nativeButton={false} render={<a href={`/api/pdf/assessment/${a.id}`} />}>Download report</Button>}
      {done && can && a.company_id && <><ActionButton size="sm" variant="outline" success="Added to recommendations" run={() => A.recommendFromAssessment({ id: a.id, ai: false })}>Add recommendations</ActionButton>{ai && <ActionButton size="sm" variant="outline" success="Added to recommendations" run={() => A.recommendFromAssessment({ id: a.id, ai: true })}>Recommend with AI</ActionButton>}</>}
      {done && sell && <NewProposal business={a.business_id} assessment={a.id} ai={ai} />}{can && !busy(a.status) && <ActionButton size="sm" variant="ghost" confirm="Delete this audit?" onDone={() => router.push("/audits")} run={() => A.deleteAssessment({ id: a.id })}>Delete</ActionButton>}</>}>
      {a.error && <p role="alert" className="rounded-lg border bg-muted px-4 py-2 text-sm">{a.error}</p>}
      <div className="grid items-start gap-4 lg:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="grid grid-cols-1 content-start gap-4"><Panel title="Details"><Facts items={[["Type", KIND[a.kind]], ["Website", <ExternalLink key="u" href={a.url} />], ["Company", a.company_id && <Link className={linkClass} href={`/companies/${a.company_id}`}>{a.name}</Link>], ["Checked", date(a.completed_at, ctx.timezone, true)], ...(a.kind === "visiscan" && done ? [["AI visibility", delta(a.visibility_score, previous?.visibility_score)], ["AI readiness", delta(a.readiness_score, previous?.readiness_score)]] as [string, string][] : [])]} /></Panel>
          {previous && done && <Panel title="Since the last audit"><p className="mb-1 text-sm text-muted-foreground"><Link className={linkClass} href={`/audits/${previous.id}`}>{date(previous.completed_at, ctx.timezone)}</Link></p>{changed.length ? <ul className="grid gap-1 text-sm">{changed.map((c) => <li key={c}>{c}</li>)}</ul> : <p className="text-sm">No checked item changed.</p>}</Panel>}
          {a.limits.length > 0 && <Panel title="Limits"><ul className="grid gap-1.5 text-sm text-muted-foreground">{a.limits.map((l) => <li key={l}>{l}</li>)}</ul></Panel>}</div>
        {a.status === "needs_confirmation" && p ? <Panel title="Confirm these details"><p className="mb-4 text-sm text-muted-foreground">VisiScan uses them to choose its questions.{p.guessed?.length ? ` It guessed: ${p.guessed.join(", ")}.` : ""}</p>{can && <RecordForm submitLabel="Confirm and continue" success="Scan continued" submit={(v: { aliases: string[] }) => A.confirmScan({ id: a.id, profile: v as never })} defaults={{ name: p.name, industry: p.industry, service: p.service, country: p.country, region: p.region ?? "", city: p.city ?? "", scope: p.scope, locale: p.locale, aliases: p.aliases ?? [] }}
            fields={[{ name: "name", label: "Business name" }, { name: "service", label: "Main service" }, { name: "industry", label: "Industry", hint: "Use VisiScan's industry names." }, { name: "country", label: "Country code" }, { name: "region", label: "Region" }, { name: "city", label: "City" }, { name: "scope", label: "Market", type: "select", options: [{ value: "local", label: "Local" }, { value: "national", label: "National" }] }, { name: "locale", label: "Language" }, { name: "aliases", label: "Other names", type: "list", hint: "One per line" }]} />}</Panel>
          : <Panel title="Findings">{a.findings.length ? <Findings items={a.findings} /> : <Empty title={busy(a.status) ? "Checking" : "No findings"} />}</Panel>}
      </div>
    </Page>
  );
}

export function Scoring({ config, top, counts }: { config: ScoringConfig; top: { id: string; name: string; company: string | null; score: number }[]; counts: { scored: number; unscored: number } }) {
  const admin = useCan("settings.manage"), can = useCan("contacts.write");
  return (
    <Page title="Lead scoring" actions={can && <ActionButton size="sm" success="Scoring started" run={() => A.rescoreAll({})}>Score all contacts</ActionButton>}>
      <p className="max-w-3xl text-sm text-muted-foreground">A score from 0 to 100 ranks who to look at first. It is a starting assumption, not a chance of buying. It uses only business facts stored here.</p>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Panel title="Highest scores"><p className="mb-2 text-sm text-muted-foreground">{counts.scored.toLocaleString("en-US")} scored, {counts.unscored.toLocaleString("en-US")} not scored yet.</p>{top.length === 0 ? <Empty title="No scores yet" /> : <ul className="divide-y text-sm">{top.map((c) => <li key={c.id} className="flex items-center gap-3 py-2"><div className="min-w-0 flex-1"><Link className={linkClass} href={`/contacts/${c.id}`}>{c.name}</Link>{c.company && <span className="block truncate text-muted-foreground">{c.company}</span>}</div><Pill>{band(c.score)}</Pill><span className="w-8 text-right tabular-nums">{c.score}</span></li>)}</ul>}</Panel>
        <Panel title="Model">{admin ? <RecordForm success="Saved. Scores are being updated." submit={A.saveScoring} defaults={{ ...config.weights, industries: config.industries, countries: config.countries, sizes: config.sizes }} fields={[...Object.entries(CATEGORIES).map(([name, label]) => ({ name, label: `${label} (points)`, type: "number" as const })), { name: "sizes", label: "Target company sizes", type: "checks", options: EMPLOYEE_RANGES.map((x) => ({ value: x, label: x })) }, { name: "industries", label: "Target industries", type: "list", hint: "One per line. Part of a name is enough." }, { name: "countries", label: "Target countries", type: "list", hint: "One per line, spelled as on your records." }]} />
          : <Facts items={[...Object.entries(CATEGORIES).map(([k, label]) => [label, `${config.weights[k as keyof typeof CATEGORIES]} points`] as [string, string]), ["Industries", config.industries.join(", ")], ["Countries", config.countries.join(", ")], ["Sizes", config.sizes.join(", ")]]} />}</Panel>
      </div>
    </Page>
  );
}
export function ScorePanel({ contact, history }: { contact: string; history: ScoreRow[] }) {
  const { ctx } = useApp(), can = useCan("contacts.write"), [open, setOpen] = useState(false), now = history[0];
  return <Panel title="Lead score" actions={can && <div className="flex gap-1"><ActionButton size="sm" variant="ghost" success="Score updated" confirm={now?.override_reason ? "Replace the manual score with a calculated one?" : undefined} run={() => A.rescore({ contact_id: contact })}>{now ? "Recalculate" : "Calculate"}</ActionButton><Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Set</Button></div>}>
    {!now ? <p className="text-sm text-muted-foreground">Not scored yet.</p> : <div className="grid grid-cols-1 gap-3 text-sm"><p><span className="text-2xl font-semibold tabular-nums">{now.score}</span> <span className="text-muted-foreground">{band(now.score)}</span></p>{now.override_reason ? <p>Set by {now.by ?? "someone"}: {now.override_reason}</p> : <details><summary className="cursor-pointer">Why this score</summary><div className="mt-2"><Factors items={now.factors} /></div></details>}
      {history.length > 1 && <details><summary className="cursor-pointer">History</summary><ul className="mt-2 grid gap-1 text-muted-foreground">{history.map((h) => <li key={h.id} className="flex justify-between gap-2"><span>{date(h.created_at, ctx.timezone, true)}{h.override_reason && `, set by hand: ${h.override_reason}`}</span><span className="tabular-nums">{h.score}</span></li>)}</ul></details>}</div>}
    <FormDialog title="Set the score by hand" open={open} onOpenChange={setOpen}><RecordForm success="Score set" onDone={() => setOpen(false)} submit={(v: object) => A.setScore({ contact_id: contact, ...v } as never)} defaults={{ score: now?.score ?? 50, reason: "" }} fields={[{ name: "score", label: "Score", type: "number" }, { name: "reason", label: "Reason", wide: true, required: true, hint: "Kept in the history. The score stays until someone recalculates it." }]} /></FormDialog></Panel>;
}

export function Recommendations({ items, view }: { items: Recommendation[]; view: string }) {
  const can = useCan("research.write");
  return (
    <Page title="Recommendations" count={items.length} actions={can && <ActionButton size="sm" variant="outline" success="Records checked" run={() => A.refreshRecommendations({})}>Check records</ActionButton>}>
      <Tabs items={[["open", "Open"], ["accepted", "Accepted"], ["dismissed", "Dismissed"]].map(([k, label]) => ({ label, href: `/recommendations?view=${k}`, active: view === k }))} />
      <Panel>{items.length === 0 ? <Empty title="Nothing here">{view === "open" && "Check your records for deals that need attention, or add recommendations from a website audit."}</Empty> : <ul className="divide-y text-sm">{items.map((r) => <li key={r.id} className="grid gap-1.5 py-3"><div className="flex flex-wrap items-center gap-2"><span className="font-medium">{r.title}</span><Pill>{r.source === "ai" ? "Written by AI" : "Rule"}</Pill><Link className={`${linkClass} ml-auto`} href={r.href}>{r.subject}</Link></div>{r.detail && <p>{r.detail}</p>}{r.evidence.length > 0 && <ul className="text-muted-foreground">{r.evidence.map((e) => <li key={e}>{e}</li>)}</ul>}
        {can && r.status === "open" && <div className="flex gap-2"><ActionButton size="sm" variant="outline" success="Task created" run={() => A.resolveRecommendation({ id: r.id, accept: true })}>Create task</ActionButton><ActionButton size="sm" variant="ghost" run={() => A.resolveRecommendation({ id: r.id, accept: false })}>Dismiss</ActionButton></div>}</li>)}</ul>}</Panel>
    </Page>
  );
}

export function NewProposal({ business, assessment, deal, ai }: { business: string; assessment?: string; deal?: string; ai: boolean }) {
  const router = useRouter(), can = useCan("proposals.write"), go = (id?: string) => id && router.push(`/proposals/${id}`);
  const run = (x: boolean) => async () => { const r = await A.createProposal({ business_id: business, assessment_id: assessment, deal_id: deal, ai: x }); if (r.ok) go(r.data); return r; };
  return can && <><ActionButton size="sm" variant="outline" run={run(false)}>Create proposal</ActionButton>{ai && <ActionButton size="sm" variant="outline" run={run(true)}>Draft proposal with AI</ActionButton>}</>;
}
export function AiEmail({ contact, mailboxes }: { contact: string; mailboxes: { id: string; address: string }[] }) {
  const router = useRouter(), can = useCan("ai.use"), write = useCan("email.write"), [open, setOpen] = useState(false);
  if (!can || !write || !mailboxes.length) return null;
  return <><Button variant="outline" size="sm" onClick={() => setOpen(true)}>Draft with AI</Button><FormDialog title="Draft an email with AI" open={open} onOpenChange={setOpen}><RecordForm submitLabel="Write draft" submit={(v: { mailbox_id: string; goal: string }) => A.draftOutreach({ contact_id: contact, ...v })} onDone={(t) => router.push(`/inbox?view=drafts&thread=${t}`)} defaults={{ mailbox_id: mailboxes[0].id, goal: "" }} fields={[{ name: "mailbox_id", label: "From", type: "select", options: mailboxes.map((m) => ({ value: m.id, label: m.address })) }, { name: "goal", label: "What should this email achieve?", type: "textarea", required: true, hint: "Claude receives this contact's name, job title and company, the latest website check and your last five emails with them. You review the draft before anything is sent." }]} /></FormDialog></>;
}

const SERVICES = [["visiscan", "VisiScan", "API key", "Needs the scans:read and scans:write scopes."], ["dataforseo", "DataForSEO", "login:password", "Finds businesses by industry and place. Paid per search."], ["anthropic", "Claude (Anthropic)", "API key", "Writes drafts from your records. Billed to your Anthropic account."]] as const;
export type AiState = { enabled: boolean; model: string; limit: number; spent: number; models: Record<string, string> };
export function ServiceKeys({ saved, ai }: { saved: string[]; ai: AiState }) {
  const admin = useCan("settings.manage"), [edit, setEdit] = useState("");
  return <><Panel title="Research and AI services"><ul className="divide-y text-sm">{SERVICES.map(([k, name, label, hint]) => <li key={k} className="grid gap-2 py-3"><div className="flex flex-wrap items-center gap-2"><div className="min-w-0 flex-1"><p className="font-medium">{name}</p><p className="text-muted-foreground">{hint}</p></div><Pill>{saved.includes(k) ? "Key saved" : "Not connected"}</Pill>{admin && <Button size="sm" variant="outline" aria-label={`${saved.includes(k) ? "Replace" : "Add"} ${name} key`} onClick={() => setEdit(edit === k ? "" : k)}>{saved.includes(k) ? "Replace" : "Add key"}</Button>}{admin && saved.includes(k) && <ActionButton size="sm" variant="ghost" confirm={`Remove the ${name} key?`} run={() => A.removeIntegration({ provider: k })}>Remove</ActionButton>}</div>
      {edit === k && <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); }}><SecretField provider={k} label={`${name} ${label}`} done={() => setEdit("")} /></form>}</li>)}</ul></Panel>
    <Panel title="AI settings"><p className="mb-4 text-sm text-muted-foreground">About {usd(ai.spent)} used this month, estimated from list prices. AI writes drafts only. It cannot send email or change records.</p>{admin ? <RecordForm success="AI settings saved" submit={A.saveAiSettings} defaults={{ enabled: ai.enabled, model: ai.model, limit: (ai.limit / 1e6).toFixed(2) }} fields={[{ name: "enabled", label: "Allow AI features", type: "checkbox", wide: true }, { name: "model", label: "Model", type: "select", options: opts(ai.models) }, { name: "limit", label: "Monthly limit in US dollars" }]} /> : <p className="text-sm">{ai.enabled ? "AI features are on." : "AI features are off."}</p>}</Panel></>;
}
function SecretField({ provider, label, done }: { provider: "visiscan" | "dataforseo" | "anthropic"; label: string; done: () => void }) {
  const [v, setV] = useState("");
  return <><Input type="password" autoComplete="off" aria-label={label} placeholder={label} value={v} onChange={(e) => setV(e.target.value)} /><ActionButton size="sm" type="submit" success="Key saved. It has not been tested yet." onDone={done} run={() => A.saveIntegration({ provider, secret: v })}>Save</ActionButton></>;
}
