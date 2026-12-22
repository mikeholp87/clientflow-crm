import "server-only";
import type { Tx } from "../db";
import type { Context } from "../context";
/** Which outside services this workspace has keys for. Saved does not mean tested. */
export async function services(tx: Tx, ctx: Context) {
  const saved = ctx.isDemo ? [] : (await tx`select provider from integrations where org_id = ${ctx.orgId}`).map((r) => r.provider as string);
  const [s] = await tx`select enabled, model, monthly_limit_micros, app.ai_spend(org_id) as spent from ai_settings where org_id = ${ctx.orgId}`;
  return { saved, visi: saved.includes("visiscan"), directory: saved.includes("dataforseo"), ai: !!s?.enabled && saved.includes("anthropic") && ctx.permissions.includes("ai.use"), settings: { enabled: !!s?.enabled, model: (s?.model as string) ?? "claude-opus-5-6", limit: (s?.monthly_limit_micros as number) ?? 20_000_000, spent: (s?.spent as number) ?? 0 } };
}
export const isId = (v: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
