import type { Metadata } from "next";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { Segments } from "@/components/crm/marketing";
import { startable } from "@/server/automation/state";
import { listForms, listMarketing, listSegments } from "@/server/marketing";
export const metadata: Metadata = { title: "Audience segments" };
const pick = (l: { id: string; name: string }[]) => l.map(({ id, name }) => ({ id, name }));
export default async function Page() {
  const ctx = await requireContext("marketing.read"), all = { ...ctx, businessId: null };
  return <Segments {...await withUser(ctx.userId, async (tx) => ({ items: await listSegments(tx, ctx), forms: pick(await listForms(tx, all)), campaigns: pick(await listMarketing(tx, all)), sequences: ctx.permissions.includes("workflows.write") ? pick(await startable(tx, ctx, ["sequence"])) : [] }))} />;
}
