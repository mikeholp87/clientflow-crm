import type { Metadata } from "next";
import { Audits } from "@/components/crm/revenue";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listAssessments } from "@/server/revenue/assess";
import { services } from "@/server/revenue/state";
export const metadata: Metadata = { title: "Website audits" };
export default async function Page() {
  const ctx = await requireContext("research.read");
  return <Audits {...await withUser(ctx.userId, async (tx) => ({ items: [...(await listAssessments(tx, ctx))], visi: (await services(tx, ctx)).visi }))} />;
}
