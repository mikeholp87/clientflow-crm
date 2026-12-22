import type { Metadata } from "next";
import { ImportWizard } from "@/components/crm/import-wizard";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import type { ImportRecord } from "@/server/crm/imports";
export const metadata: Metadata = { title: "Import contacts" };
export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const [ctx, { id }] = [await requireContext("contacts.import"), await searchParams];
  const history = await withUser(ctx.userId, (tx) => tx<ImportRecord[]>`select * from imports where org_id = ${ctx.orgId} and status <> 'uploading' order by created_at desc limit 50`);
  return <ImportWizard history={[...history]} current={history.find((h) => h.id === id) ?? null} />;
}
