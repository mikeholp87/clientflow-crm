import "server-only";
import type { ComponentProps } from "react";
import { Document, Link, Page, renderToBuffer, StyleSheet, Text, View } from "@react-pdf/renderer";
import { lineNet, lineTotals, oneTime, type Line, type Milestone } from "@/lib/billing";
import { advice, gaps, implication } from "@/lib/findings";
import { minorDigits } from "@/lib/format";
import { cellText, type Column, type ReportResult } from "@/lib/report-spec";
import type { AssessmentRow } from "./assess";
import type { Section } from "./propose";

export type Brand = { name: string; color: string; website: string | null; booking_url: string | null };
const s = StyleSheet.create({ row: { flexDirection: "row", paddingVertical: 4, borderBottomWidth: 0.5, borderColor: "#CBD5E1" }, page: { padding: 48, paddingBottom: 60, fontSize: 10, lineHeight: 1.45, color: "#0F172A" }, h1: { fontSize: 20, lineHeight: 1.2, marginBottom: 6 }, h2: { fontSize: 13, marginTop: 16, marginBottom: 6 }, muted: { color: "#475569" }, item: { marginBottom: 8 }, bold: { fontFamily: "Helvetica-Bold" }, foot: { position: "absolute", bottom: 28, left: 48, right: 48, fontSize: 8, color: "#475569" } });
// ponytail: the built-in PDF font covers Western European text only. Register a wider font when a client name needs one.
const safe = (t: string) => t.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\u2026/g, "...").replace(/[^\n\u0020-\u007e\u00a0-\u00ff\u20ac]/g, "?");
const T = ({ children, style }: { children: string; style?: ComponentProps<typeof View>["style"] }) => <Text style={style}>{safe(children)}</Text>;
function Sheet({ brand, title, sub, children }: { brand: Brand; title: string; sub: string; children: React.ReactNode }) {
  return <Document title={title} author={brand.name}><Page size="A4" style={s.page}><View style={{ height: 4, backgroundColor: brand.color, marginBottom: 20 }} /><T style={[s.bold, { color: brand.color, marginBottom: 14 }]}>{brand.name}</T><T style={s.h1}>{title}</T><T style={s.muted}>{sub}</T>{children}
    {brand.booking_url && <Text style={{ marginTop: 18 }}>Book a call: <Link src={brand.booking_url}>{brand.booking_url}</Link></Text>}<Text fixed style={s.foot} render={({ pageNumber, totalPages }) => `${safe(brand.name)}   Page ${pageNumber} of ${totalPages}`} /></Page></Document>;
}
export function assessmentPdf(a: AssessmentRow, brand: Brand): Promise<Buffer> {
  const g = gaps(a.findings), ok = a.findings.filter((f) => f.state === "seen"), unknown = a.findings.filter((f) => f.state === "unknown"), day = new Date(a.completed_at!).toISOString().slice(0, 10);
  const source = a.kind === "site" ? "first page of the website" : "VisiScan scan of the website";
  return renderToBuffer(<Sheet brand={brand} title={`Website review: ${a.name}`} sub={`${a.url}, reviewed ${day}`}>
    <Text style={s.h2}>Summary</Text><T>{`We reviewed the ${source}. ${ok.length} item${ok.length === 1 ? " was" : "s were"} seen, ${g.length} ${g.length === 1 ? "is" : "are"} worth discussing and ${unknown.length} could not be checked.`}</T>
    {a.visibility_score !== null && <T>{`AI visibility score: ${a.visibility_score} of 100, measured by VisiScan.`}</T>}{a.readiness_score !== null && <T>{`AI readiness score: ${a.readiness_score} of 100, measured by VisiScan.`}</T>}
    <Text style={s.h2}>Findings and recommendations</Text>{g.length === 0 ? <Text>Nothing to recommend from this review.</Text> : g.map((f) => <View key={f.key} style={s.item} wrap={false}><T style={s.bold}>{f.label}</T><T>{`Evidence: ${f.evidence}`}</T>{implication(f) ? <T>{`Why it may matter: ${implication(f)}`}</T> : null}{advice(f) ? <T>{`Suggestion: ${advice(f)}`}</T> : null}</View>)}
    {ok.length > 0 && <><Text style={s.h2}>Seen</Text>{ok.map((f) => <T key={f.key}>{`${f.label}: ${f.evidence}`}</T>)}</>}{unknown.length > 0 && <><Text style={s.h2}>Not checked</Text>{unknown.map((f) => <T key={f.key}>{`${f.label}: ${f.evidence}`}</T>)}</>}
    <Text style={s.h2}>Suggested plan</Text><Text>1. Confirm which findings matter to the business.</Text><Text>2. Agree the scope and the order of work.</Text><Text>3. Make the changes and run this review again to compare.</Text>
    <Text style={s.h2}>Limits of this review</Text>{a.limits.map((l) => <T key={l}>{`- ${l}`}</T>)}</Sheet>);
}
const amount = (minor: number, currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "code" }).format(minor / 10 ** minorDigits(currency)).replace(/\u00a0/g, " ");
const pct = (bp: number) => `${bp / 100}%`;
type Row = { description: string; quantity: number; unit_minor: number; discount_bp: number; tax_bp: number; interval?: string | null };
function Table({ rows, currency, totals: t }: { rows: Row[]; currency: string; totals: [string, string][] }) {
  const line = (c: string[], key: number | string, bold = {}) => <View key={key} wrap={false} style={s.row}><T style={[{ flex: 1, paddingRight: 8 }, bold]}>{c[0]}</T>{[50, 95, 95].map((width, j) => <T key={j} style={[{ width, textAlign: "right" }, bold]}>{c[j + 1]}</T>)}</View>;
  return <View style={{ marginTop: 10 }}>{line(["Description", "Quantity", "Price", "Amount"], "head", s.bold)}{rows.map((r, i) => line([[r.description, r.discount_bp ? `less ${pct(r.discount_bp)}` : "", r.tax_bp ? `plus ${pct(r.tax_bp)} tax` : "", r.interval ? `billed every ${r.interval}` : ""].filter(Boolean).join(", "), String(r.quantity), amount(r.unit_minor, currency), amount(lineNet(r), currency)], i))}
    {t.map(([k, v], i) => <View key={k} style={{ flexDirection: "row", justifyContent: "flex-end", paddingTop: 4 }}><T style={i === t.length - 1 ? s.bold : s.muted}>{k}</T><T style={[{ width: 120, textAlign: "right" }, i === t.length - 1 ? s.bold : {}]}>{v}</T></View>)}</View>;
}
type Doc = { kind: "proposal" | "quote" | "contract"; title: string; sections: Section[]; created_at: Date | string; items: Line[]; schedule: Milestone[]; currency: string; status: string; version: number; expires_on: string | null; answered_at: Date | string | null; answered_name: string | null };
const ymd = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
export function proposalPdf(p: Doc, brand: Brand): Promise<Buffer> {
  const once = lineTotals(oneTime(p.items)), rec = (["month", "quarter", "year"] as const).flatMap((k) => { const l = p.items.filter((x) => x.interval === k); return l.length ? [[`Every ${k}`, amount(lineTotals(l).total, p.currency)] as [string, string]] : []; });
  return renderToBuffer(<Sheet brand={brand} title={p.title} sub={`${p.status === "draft" ? "Draft" : `Version ${p.version}`}, ${ymd(p.created_at)}${p.expires_on ? `, valid until ${p.expires_on}` : ""}`}>{p.sections.map((x, i) => <View key={i}><T style={s.h2}>{x.heading}</T>{x.body.split("\n").map((l, j) => <T key={j}>{l || " "}</T>)}</View>)}
    {p.items.length > 0 && <><Text style={s.h2}>Pricing</Text><Table rows={p.items} currency={p.currency} totals={[...rec, ["Subtotal", amount(once.subtotal, p.currency)], ...(once.tax ? [["Tax", amount(once.tax, p.currency)] as [string, string]] : []), ["Total", amount(once.total, p.currency)]]} /></>}
    {p.schedule.length > 0 && <><Text style={s.h2}>Payment schedule</Text>{p.schedule.map((m, i) => <T key={i}>{`${m.label}: ${m.percent}%${m.days ? `, due ${m.days} days after acceptance` : ", due on acceptance"}`}</T>)}</>}
    <Text style={s.h2}>Acceptance</Text><T>{p.status === "accepted" && p.answered_at ? `Accepted online by ${p.answered_name} on ${ymd(p.answered_at)}.` : p.status === "declined" ? "Declined." : "Not accepted yet."}</T></Sheet>);
}
export type InvoiceDoc = { number: string; status: string; currency: string; issued_on: string; due_on: string; note: string; subtotal_minor: number; tax_minor: number; total_minor: number; paid_minor: number; bill_to: string | null; items: Row[]; from: { legal_name: string | null; address: string | null; tax_number: string | null; footer: string | null } };
export const invoicePdf = (i: InvoiceDoc, brand: Brand) => renderToBuffer(<Sheet brand={{ ...brand, booking_url: null }} title={`Invoice ${i.number}`} sub={`Issued ${i.issued_on}, due ${i.due_on}${i.status === "void" ? ", VOID" : ""}`}>
  <View style={{ flexDirection: "row", marginTop: 14, gap: 24 }}><View style={{ flex: 1 }}><Text style={s.bold}>From</Text><T>{i.from.legal_name || brand.name}</T>{i.from.address ? <T>{i.from.address}</T> : null}{i.from.tax_number ? <T>{`Tax number: ${i.from.tax_number}`}</T> : null}</View><View style={{ flex: 1 }}><Text style={s.bold}>To</Text><T>{i.bill_to ?? ""}</T></View></View>
  <Table rows={i.items} currency={i.currency} totals={[["Subtotal", amount(i.subtotal_minor, i.currency)], ["Tax", amount(i.tax_minor, i.currency)], ["Total", amount(i.total_minor, i.currency)], ["Paid", amount(i.paid_minor, i.currency)], ["Balance due", amount(i.status === "void" ? 0 : Math.max(0, i.total_minor - i.paid_minor), i.currency)]]} />
  {i.note ? <T style={{ marginTop: 14 }}>{i.note}</T> : null}{i.from.footer ? <T style={[s.muted, { marginTop: 14 }]}>{i.from.footer}</T> : null}</Sheet>);
export function reportPdf(r: ReportResult, brand: Brand): Promise<Buffer> {
  const right = (c: Column) => !!c.type && c.type !== "text" && c.type !== "date", many = r.columns.length > 6, size = many ? 7 : 8;
  const line = (cells: string[], key: number | string, bold = {}) => <View key={key} wrap={false} style={s.row} fixed={key === "head"}>{cells.map((v, i) => <T key={i} style={[{ flex: i === 0 ? 2 : 1, paddingRight: 6, fontSize: size, textAlign: right(r.columns[i]) ? "right" : "left" }, bold]}>{v}</T>)}</View>;
  // ponytail: a PDF is for reading, so it stops at 200 rows. The CSV has all of them.
  const rows = r.rows.slice(0, 200);
  return renderToBuffer(<Sheet brand={brand} title={r.title} sub={r.range ? `${r.range.from} to ${r.range.to}` : `As of ${ymd(new Date())}`}><T style={[s.muted, { marginTop: 8 }]}>{r.about}</T><View style={{ marginTop: 12 }}>{line(r.columns.map((c) => c.label), "head", s.bold)}{rows.map((x, i) => line(r.columns.map((c) => cellText(c, x) || "-"), i))}</View>
    {r.rows.length === 0 && <Text style={{ marginTop: 10 }}>Nothing to show for this period.</Text>}{r.rows.length > rows.length && <T style={[s.muted, { marginTop: 10 }]}>{`The first ${rows.length} of ${r.rows.length} rows. Download the CSV for all of them.`}</T>}</Sheet>);
}
