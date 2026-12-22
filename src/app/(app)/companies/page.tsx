import type { Metadata } from "next";
import { CompaniesList } from "@/components/crm/lists";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import type { ListParams } from "@/server/crm/contacts";
import { listCompanies } from "@/server/crm/records";
import { savedViews } from "@/server/crm/views";

export const metadata: Metadata = { title: "Companies" };
export default async function Page({ searchParams }: { searchParams: Promise<ListParams> }) {
  const [ctx, p] = [await requireContext("contacts.read"), await searchParams];
  const props = await withUser(ctx.userId, async (tx) => ({ data: await listCompanies(tx, ctx, p), views: await savedViews(tx, ctx, "companies") }));
  return <CompaniesList {...props} />;
}
