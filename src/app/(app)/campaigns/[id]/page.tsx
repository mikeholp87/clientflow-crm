import type { Metadata } from "next";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { notFound } from "next/navigation";
import { CampaignPage } from "@/components/crm/marketing";
import { campaignLinks, isUuid, listMarketing, listPages } from "@/server/marketing";
export const metadata: Metadata = { title: "Campaign" };
const base = () => new URL(process.env.APP_URL ?? "http://localhost:3000").origin;
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("marketing.read"), await params];
  if (!isUuid(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => { const [c] = await listMarketing(tx, ctx, id); return c && { c, links: await campaignLinks(tx, id), pages: (await listPages(tx, { ...ctx, businessId: c.business_id })).filter((p) => p.status === "published").map(({ slug, name }) => ({ slug, name })) }; });
  if (!d) notFound();
  return <CampaignPage {...d} base={base()} />;
}
