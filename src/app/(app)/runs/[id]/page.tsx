import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RunDetail } from "@/components/crm/automation";
import { listRuns, runSteps } from "@/server/automation/state";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Run" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("workflows.read"), await params];
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => ({ r: (await listRuns(tx, ctx, { id }))[0], steps: await runSteps(tx, id) }));
  if (!d.r) notFound();
  return <RunDetail r={{ ...d.r, graph: null }} steps={d.steps} />;
}
