import type { Metadata } from "next";
import { ApiKeys, type ApiKey } from "@/components/crm/platform";
import { inputSchema } from "@/server/api/call";
import { ENDPOINTS } from "@/server/api/endpoints";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "API keys" };
export default async function Page() {
  const ctx = await requireContext("api.manage");
  const keys = await withUser(ctx.userId, async (tx) => [...(await tx<ApiKey[]>`select k.id, k.name, k.prefix, k.scopes, k.business_id, k.expires_at, k.last_used_at, k.created_at, coalesce(nullif(p.full_name,''), p.email::text) as by from api_keys k join profiles p on p.id = k.user_id where k.org_id = ${ctx.orgId} order by k.created_at desc`)]);
  const endpoints = ENDPOINTS.map((e) => { const s = inputSchema(e); return { method: e.method, path: e.path, scopes: e.scopes, summary: e.summary, about: e.about ?? "", tool: e.tool?.name ?? null, fields: Object.entries(s.properties).map(([name, f]) => ({ name, required: s.required?.includes(name) ?? false, about: [f.description, Array.isArray(f.enum) ? `One of ${f.enum.join(", ")}` : null].filter(Boolean).join(". ") })) }; });
  return <ApiKeys keys={keys} endpoints={endpoints} base={process.env.APP_URL ?? "http://localhost:3000"} />;
}
