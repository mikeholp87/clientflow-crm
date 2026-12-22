import type { Metadata } from "next";
import { Agents, type AgentChange } from "@/components/crm/platform";
import { TOOLS } from "@/server/api/mcp";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "AI agents" };
export default async function Page() {
  const ctx = await requireContext("api.manage");
  const d = await withUser(ctx.userId, async (tx) => ({ keys: (await tx`select count(*)::int as n from api_keys where org_id = ${ctx.orgId} and user_id = ${ctx.userId}`)[0].n as number,
    changes: [...(await tx<AgentChange[]>`select id::text, via, action, entity_type as entity, created_at as at from audit_logs where org_id = ${ctx.orgId} and via is not null order by created_at desc limit 20`)] }));
  return <Agents base={process.env.APP_URL ?? "http://localhost:3000"} tools={TOOLS.map((e) => ({ name: e.tool.name, about: e.summary, scopes: e.scopes, writes: e.method !== "GET" }))} {...d} />;
}
