import type { Metadata } from "next";
import Link from "@/components/link";
import { Empty, Page } from "@/components/crm/ui";
import { date } from "@/lib/format";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Audit logs" };
const show = (v: unknown) => (v === null || v === "" ? "empty" : typeof v === "object" ? JSON.stringify(v) : String(v)).slice(0, 80);
export default async function Audit({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  const [ctx, p] = [await requireContext("audit.read"), await searchParams];
  const before = /^\d{1,15}$/.test(p.before ?? "") ? Number(p.before) : null;
  const rows = await withUser(ctx.userId, (tx) => tx`select a.id, a.action, a.entity_type, a.entity_id, a.changes, a.created_at, coalesce(nullif(u.full_name,''), u.email::text) as actor from audit_logs a left join profiles u on u.id = a.actor_id
    where a.org_id = ${ctx.orgId} ${ctx.businessId ? tx`and a.business_id = ${ctx.businessId}` : tx``} ${before ? tx`and a.id < ${before}` : tx``} order by a.id desc limit 100`);
  return (
    <Page title="Audit logs"><div className="overflow-x-auto rounded-lg border bg-card">{rows.length === 0 ? <Empty title="No entries" /> : (
      <table className="w-full text-sm"><thead className="border-b text-left text-xs text-muted-foreground"><tr>{["When", "Who", "Action", "Record", "Changes"].map((h) => <th key={h} className="h-9 px-3 font-medium">{h}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id} className="border-b align-top last:border-0"><td className="px-3 py-2 whitespace-nowrap">{date(r.created_at, ctx.timezone, true)}</td><td className="px-3 py-2">{r.actor ?? "System"}</td><td className="px-3 py-2">{r.action}</td><td className="px-3 py-2">{r.entity_type.replace(/_/g, " ")}</td>
          <td className="px-3 py-2 text-xs text-muted-foreground">{r.action === "update" ? Object.entries(r.changes as Record<string, [unknown, unknown]>).slice(0, 6).map(([k, [a, b]]) => <span key={k} className="block">{k.replace(/_/g, " ")}: {show(a)} to {show(b)}</span>) : null}</td></tr>)}</tbody></table>)}</div>
      {rows.length === 100 && <Link className="justify-self-end text-sm text-primary hover:underline" href={`?before=${rows[99].id}`}>Older entries</Link>}</Page>
  );
}
