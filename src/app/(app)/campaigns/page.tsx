import type { Metadata } from "next";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { Campaigns } from "@/components/crm/marketing";
import { listMarketing } from "@/server/marketing";
export const metadata: Metadata = { title: "Campaigns" };
export default async function Page() { const ctx = await requireContext("marketing.read"); return <Campaigns items={await withUser(ctx.userId, (tx) => listMarketing(tx, ctx))} />; }
