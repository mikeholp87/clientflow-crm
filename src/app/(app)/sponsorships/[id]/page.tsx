import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SponsorshipView } from "@/components/crm/sales";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { isId, services } from "@/server/revenue/state";
import { ASSIST, deliverables, listSponsorships } from "@/server/sales/sponsorships";
export const metadata: Metadata = { title: "Sponsorship" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("sponsorships.read"), await params];
  if (!isId(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => { const [s] = await listSponsorships(tx, ctx, id); return s && { s, items: await deliverables(tx, id), ai: (await services(tx, ctx)).ai && ctx.permissions.includes("ai.use"), mailboxes: [...(await tx<{ id: string; address: string }[]>`select id, address from mailboxes where org_id = ${ctx.orgId} and status = 'connected' order by business_id = ${s.business_id} desc`)] }; });
  if (!d) notFound();
  return <SponsorshipView {...d} tasks={ASSIST} />;
}
