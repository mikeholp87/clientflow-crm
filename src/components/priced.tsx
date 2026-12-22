import { lineNet, lineTotals, type Line } from "@/lib/billing";
import { INTERVAL } from "@/lib/constants";
import { money } from "@/lib/format";
/** Read-only priced lines for customers. */
export function Priced({ lines, currency }: { lines: Omit<Line, "product_id">[]; currency: string }) {
  const all = lines.map((l) => ({ ...l, product_id: null })), t = lineTotals(all.filter((l) => !l.interval));
  return <div className="overflow-x-auto rounded-lg border bg-card"><table className="w-full text-sm [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_th]:font-medium [&_tbody]:divide-y [&_thead]:border-b"><thead className="text-muted-foreground"><tr><th className="text-left">Description</th><th className="text-right">Quantity</th><th className="text-right">Price</th><th className="text-right">Amount</th></tr></thead>
    <tbody>{all.map((l, i) => <tr key={i}><td>{l.description}<span className="block text-muted-foreground">{[l.interval && INTERVAL[l.interval], l.discount_bp && `${l.discount_bp / 100}% discount`, l.tax_bp && `${l.tax_bp / 100}% tax`].filter(Boolean).join(", ")}</span></td><td className="text-right tabular-nums">{l.quantity}</td><td className="text-right tabular-nums">{money(l.unit_minor, currency)}</td><td className="text-right tabular-nums">{money(lineNet(l), currency)}</td></tr>)}</tbody>
    <tfoot className="border-t text-right tabular-nums">{([["Subtotal", t.subtotal], ...(t.tax ? [["Tax", t.tax]] : []), ["Total", t.total], ...(["month", "quarter", "year"] as const).flatMap((k) => { const r = all.filter((l) => l.interval === k); return r.length ? [[`${INTERVAL[k]}, with tax`, lineTotals(r).total]] : []; })] as [string, number][]).map(([k, v]) => <tr key={k} className={k === "Total" ? "font-medium" : ""}><td colSpan={3}>{k}</td><td>{money(v, currency)}</td></tr>)}</tfoot></table></div>;
}
