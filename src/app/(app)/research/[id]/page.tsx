import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CampaignView } from "@/components/crm/revenue";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listPipelines } from "@/server/crm/records";
import { listCampaigns, listProspects } from "@/server/revenue/research";
import { isId, services } from "@/server/revenue/state";
export const metadata: Metadata = { title: "Research results" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("research.read"), await params];
  if (!isId(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => ({ c: (await listCampaigns(tx, ctx, id))[0], items: await listProspects(tx, id), pipelines: ctx.permissions.includes("deals.write") ? (await listPipelines(tx, ctx.orgId)).map(({ id, name }) => ({ id, name })) : [], visi: (await services(tx, ctx)).visi }));
  if (!d.c) notFound();
  return <CampaignView {...d} />;
}
