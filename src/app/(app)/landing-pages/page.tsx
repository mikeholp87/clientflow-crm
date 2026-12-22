import type { Metadata } from "next";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { LandingPages } from "@/components/crm/marketing";
import { listForms, listPages } from "@/server/marketing";
export const metadata: Metadata = { title: "Landing pages" };
const base = () => new URL(process.env.APP_URL ?? "http://localhost:3000").origin;
export default async function Page() {
  const ctx = await requireContext("marketing.read"), d = await withUser(ctx.userId, async (tx) => ({ items: await listPages(tx, ctx), forms: (await listForms(tx, { ...ctx, businessId: null })).map(({ id, name, business_id }) => ({ id, name, business_id })) }));
  return <LandingPages {...d} base={base()} />;
}
