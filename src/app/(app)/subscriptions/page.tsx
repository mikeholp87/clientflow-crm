import type { Metadata } from "next";
import { Subscriptions } from "@/components/crm/sales";
import { requireContext } from "@/server/context";
import { resolveRange } from "@/server/crm/dashboard";
import { withUser } from "@/server/db";
import { listSubscriptions, revenue } from "@/server/sales/billing";
export const metadata: Metadata = { title: "Subscriptions" };
export default async function Page() { const ctx = await requireContext("invoices.read"), d = await withUser(ctx.userId, async (tx) => ({ items: await listSubscriptions(tx, ctx), stats: await revenue(tx, ctx, resolveRange({}, ctx.timezone)) })); return <Subscriptions {...d} />; }
