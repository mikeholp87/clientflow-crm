import type { Metadata } from "next";
import { Runs } from "@/components/crm/automation";
import { Page as Shell, Tabs } from "@/components/crm/ui";
import { listRuns, RUN_VIEWS } from "@/server/automation/state";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Execution logs" };
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string; workflow?: string }> }) {
  const [ctx, p] = [await requireContext("workflows.read"), await searchParams], workflow = /^[0-9a-f-]{36}$/i.test(p.workflow ?? "") ? p.workflow : undefined, view = p.view && p.view in RUN_VIEWS ? p.view : "all";
  const items = await withUser(ctx.userId, (tx) => listRuns(tx, ctx, { view, workflow }));
  return <Shell title="Execution logs"><Tabs items={Object.entries(RUN_VIEWS).map(([k, label]) => ({ label, href: `/runs?view=${k}${workflow ? `&workflow=${workflow}` : ""}`, active: view === k }))} /><Runs items={items} />{items.length === 100 && <p className="text-sm text-muted-foreground">Showing the newest 100.</p>}</Shell>;
}
