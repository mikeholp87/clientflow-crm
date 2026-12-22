import type { Metadata } from "next";
import { SettingsView } from "@/components/crm/admin";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { lookups } from "@/server/crm/records";
export const metadata: Metadata = { title: "Settings" };
export default async function Page() {
  const ctx = await requireContext();
  const d = await withUser(ctx.userId, async (tx) => ({ fields: (await lookups(tx, ctx.orgId)).fields, mfa: (await tx`select app.mfa_enrolled() as yes`)[0].yes as boolean, retention: (await tx`select retention_months as m from organizations where id = ${ctx.orgId}`)[0].m as number | null }));
  return <SettingsView {...d} />;
}
