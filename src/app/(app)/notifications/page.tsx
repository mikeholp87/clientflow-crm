import type { Metadata } from "next";
import Link from "@/components/link";
import { MarkRead } from "@/components/crm/admin";
import { Empty, Page, Panel } from "@/components/crm/ui";
import { date } from "@/lib/format";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";

export const metadata: Metadata = { title: "Notifications" };
export default async function Notifications() {
  const ctx = await requireContext();
  const rows = await withUser(ctx.userId, (tx) => tx`select id, title, body, href, read_at, created_at from notifications where org_id = ${ctx.orgId} order by created_at desc limit 100`);
  return <Page title="Notifications" actions={rows.some((r) => !r.read_at) && <MarkRead />}><Panel>{rows.length === 0 ? <Empty title="No notifications">Import results and task assignments show up here.</Empty> : <ul className="divide-y text-sm">{rows.map((n) => <li key={n.id} className="flex gap-3 py-2.5"><div className="flex-1"><p className={n.read_at ? undefined : "font-medium"}>{n.href ? <Link className="hover:underline" href={n.href}>{n.title}</Link> : n.title}</p><p className="text-muted-foreground">{n.body}</p></div><span className="text-xs text-muted-foreground">{date(n.created_at, ctx.timezone, true)}</span></li>)}</ul>}</Panel></Page>;
}
