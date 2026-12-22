import type { Metadata } from "next";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { Forms } from "@/components/crm/marketing";
import { listForms } from "@/server/marketing";
export const metadata: Metadata = { title: "Forms" };
export default async function Page() { const ctx = await requireContext("marketing.read"); return <Forms items={await withUser(ctx.userId, (tx) => listForms(tx, ctx))} />; }
