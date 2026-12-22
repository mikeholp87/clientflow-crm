import type { Metadata } from "next";
import { PipelineEditor } from "@/components/crm/admin";
import { Page, Tabs } from "@/components/crm/ui";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listPipelines } from "@/server/crm/records";
export const metadata: Metadata = { title: "Edit pipelines" };
export default async function Settings({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const [ctx, { id }] = [await requireContext("pipelines.manage"), await searchParams];
  const all = await withUser(ctx.userId, (tx) => listPipelines(tx, ctx.orgId)), pipeline = all.find((p) => p.id === id) ?? null;
  return <Page title="Edit pipelines"><Tabs items={[...all.map((p) => ({ label: p.name, href: `?id=${p.id}`, active: p.id === id })), { label: "New pipeline", href: "?", active: !pipeline }]} /><PipelineEditor key={pipeline?.id ?? "new"} pipeline={pipeline} /></Page>;
}
