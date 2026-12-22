import { AppProvider } from "@/components/crm/app-context";
import { Shell } from "@/components/crm/shell";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listPipelines, lookups } from "@/server/crm/records";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireContext();
  const data = await withUser(ctx.userId, async (tx) => ({
    lookups: await lookups(tx, ctx.orgId), pipelines: await listPipelines(tx, ctx.orgId),
    organizations: [...(await tx<{ id: string; name: string }[]>`select id, name from organizations order by name`)],
    unread: (await tx<{ n: number }[]>`select count(*) as n from notifications where org_id = ${ctx.orgId} and read_at is null`)[0].n,
    sidebar: (await tx`select value from user_preferences where org_id = ${ctx.orgId} and key = 'sidebar'`)[0]?.value as { collapsed?: boolean } | undefined,
  }));
  return <AppProvider value={{ ctx, ...data }}><Shell startCollapsed={!!data.sidebar?.collapsed}>{children}</Shell></AppProvider>;
}
