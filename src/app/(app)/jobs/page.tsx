import type { Metadata } from "next";
import { Jobs, type Job } from "@/components/crm/automation";
import { Page as Shell, Tabs } from "@/components/crm/ui";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Scheduled jobs" };
const VIEWS = { scheduled: "Scheduled", failed: "Failed", done: "Done" } as const;
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const [ctx, p] = [await requireContext("workflows.read"), await searchParams], view = p.view && p.view in VIEWS ? p.view : "scheduled";
  const d = await withUser(ctx.userId, async (tx) => ({ ...(await tx<{ seen: Date | null; alive: boolean }[]>`select app.worker_seen() as seen, coalesce(app.worker_seen() > now() - interval '2 minutes', false) as alive`)[0], items: [...(await tx<Job[]>`select id, kind, status, run_at, attempts, max_attempts, last_error, created_at, finished_at from background_jobs where org_id = ${ctx.orgId}
    and status = any(${view === "failed" ? ["failed"] : view === "done" ? ["succeeded", "canceled"] : ["queued", "running"]}) order by ${view === "scheduled" ? tx`run_at` : tx`finished_at desc nulls last`} limit 200`)] }));
  return <Shell title="Scheduled jobs"><Tabs items={Object.entries(VIEWS).map(([k, label]) => ({ label, href: `/jobs?view=${k}`, active: view === k }))} /><Jobs {...d} />{!(ctx.orgWide && ctx.permissions.includes("settings.manage")) && <p className="text-sm text-muted-foreground">You see the jobs that run in your name.</p>}</Shell>;
}
