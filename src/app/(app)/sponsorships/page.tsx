import type { Metadata } from "next";
import { Sponsorships } from "@/components/crm/sales";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listSponsorships, sponsorReport, upcoming } from "@/server/sales/sponsorships";
export const metadata: Metadata = { title: "Sponsorships" };
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const [ctx, { view }] = [await requireContext("sponsorships.read"), await searchParams], d = await withUser(ctx.userId, async (tx) => ({ items: await listSponsorships(tx, ctx), soon: await upcoming(tx, ctx) }));
  return <Sponsorships {...d} report={sponsorReport(d.items)} view={view === "report" ? "report" : "list"} />;
}
