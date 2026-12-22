import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AuditView } from "@/components/crm/revenue";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listAssessments } from "@/server/revenue/assess";
import { isId, services } from "@/server/revenue/state";
export const metadata: Metadata = { title: "Website audit" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("research.read"), await params];
  if (!isId(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => {
    const [a] = await listAssessments(tx, ctx, { id }); if (!a) return null;
    const older = a.company_id ? await listAssessments(tx, ctx, { company: a.company_id }) : [];
    return { a, previous: older.find((x) => x.kind === a.kind && x.status === "completed" && x.created_at < a.created_at) ?? null, ai: (await services(tx, ctx)).ai };
  });
  if (!d) notFound();
  return <AuditView {...d} />;
}
