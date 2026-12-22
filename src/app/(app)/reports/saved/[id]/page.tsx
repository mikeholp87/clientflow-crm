import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SavedReport, type Run, type Shown } from "@/components/crm/reports";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { UserError } from "@/server/errors";
import { listSaved, runSaved } from "@/server/reports";
import { isId } from "@/server/revenue/state";
export const metadata: Metadata = { title: "Saved report" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("reports.read"), await params];
  if (!isId(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => {
    const [saved] = await listSaved(tx, ctx.orgId, id); if (!saved) return null;
    let shown: Shown; try { shown = { spec: saved.spec, result: await runSaved(tx, ctx, saved) }; } catch (e) { if (!(e instanceof UserError)) throw e; shown = { spec: saved.spec, result: null, error: e.message }; }
    return { saved, shown, runs: [...(await tx<Run[]>`select id, created_at, jsonb_array_length(result->'rows') as rows from report_runs where report_id = ${id} order by created_at desc`)] };
  });
  if (!d) notFound();
  return <SavedReport {...d} />;
}
