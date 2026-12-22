import type { Metadata } from "next";
import { Businesses, type BusinessRecord } from "@/components/crm/admin";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Businesses" };
export default async function Page() {
  const ctx = await requireContext();
  return <Businesses items={[...(await withUser(ctx.userId, (tx) => tx<BusinessRecord[]>`select * from businesses where org_id = ${ctx.orgId} order by archived_at nulls first, created_at, name`))]} />;
}
