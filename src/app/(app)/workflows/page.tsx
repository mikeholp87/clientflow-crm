import type { Metadata } from "next";
import { Workflows } from "@/components/crm/automation";
import { listWorkflows } from "@/server/automation/state";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Workflows" };
export default async function Page() {
  const ctx = await requireContext("workflows.read");
  return <Workflows kind="workflow" items={await withUser(ctx.userId, (tx) => listWorkflows(tx, ctx, "workflow"))} />;
}
