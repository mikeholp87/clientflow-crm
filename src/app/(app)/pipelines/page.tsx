import type { Metadata } from "next";
import { Board } from "@/components/crm/board";
import { Empty } from "@/components/crm/ui";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { boardDeals, listPipelines } from "@/server/crm/records";

export const metadata: Metadata = { title: "Pipelines" };
export default async function Pipelines({ searchParams }: { searchParams: Promise<{ id?: string; view?: string }> }) {
  const [ctx, p] = [await requireContext("deals.read"), await searchParams];
  const d = await withUser(ctx.userId, async (tx) => {
    const all = await listPipelines(tx, ctx.orgId), pipeline = all.find((x) => x.id === p.id) ?? all[0];
    return pipeline ? { pipeline, deals: await boardDeals(tx, ctx, pipeline.id) } : null;
  });
  if (!d) return <Empty title="No pipelines yet">Create one under Pipelines, Edit stages.</Empty>;
  // eslint-disable-next-line react-hooks/purity -- rendered per request; passed down so server and client agree on "days in stage"
  return <Board key={d.pipeline.id} {...d} view={p.view === "forecast" ? "forecast" : "board"} now={Date.now()} />;
}
