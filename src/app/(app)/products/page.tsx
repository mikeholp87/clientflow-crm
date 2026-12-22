import type { Metadata } from "next";
import { Products } from "@/components/crm/sales";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listProducts } from "@/server/sales/state";
export const metadata: Metadata = { title: "Products and services" };
export default async function Page() { const ctx = await requireContext("products.read"); return <Products items={await withUser(ctx.userId, (tx) => listProducts(tx, ctx))} />; }
