import type { Metadata } from "next";
import { Documents } from "@/components/crm/sales";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listProposals } from "@/server/revenue/propose";
import { listTemplates } from "@/server/sales/state";
export const metadata: Metadata = { title: "Proposals" };
export default async function Page() {
  const ctx = await requireContext("proposals.read"), d = await withUser(ctx.userId, async (tx) => ({ items: await listProposals(tx, ctx, undefined, "proposal"), templates: await listTemplates(tx, ctx) }));
  return <Documents kind="proposal" {...d} />;
}
