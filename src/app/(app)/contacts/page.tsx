import type { Metadata } from "next";
import { ContactsList } from "@/components/crm/lists";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listContacts, type ListParams } from "@/server/crm/contacts";
import { savedViews } from "@/server/crm/views";

export const metadata: Metadata = { title: "Contacts" };
export default async function Page({ searchParams }: { searchParams: Promise<ListParams> }) {
  const [ctx, p] = [await requireContext("contacts.read"), await searchParams];
  const props = await withUser(ctx.userId, async (tx) => ({
    data: await listContacts(tx, ctx, p, false), views: await savedViews(tx, ctx, "contacts"),
    visibility: (await tx`select value from user_preferences where org_id = ${ctx.orgId} and key = 'contact_columns'`)[0]?.value,
  }));
  return <ContactsList {...props} leads={false} />;
}
