import "server-only";
import { z } from "zod";
import type { Finding } from "@/lib/findings";
import type { AsUser } from "../action";
import { open } from "../crypto";
import { UserError } from "../errors";

export type Service = "visiscan" | "dataforseo" | "anthropic";
export async function secretFor(asUser: AsUser, org: string, provider: Service): Promise<string> {
  const [r] = await asUser((tx) => tx<{ id: string; cipher: string }[]>`select * from app.integration_secret(${org}, ${provider})`);
  if (!r) throw new UserError(`${{ visiscan: "VisiScan", dataforseo: "DataForSEO", anthropic: "Claude" }[provider]} is not available here. An administrator can add the key on the Integrations page. Demonstration workspaces cannot use outside services.`);
  return open(r.cipher, r.id);
}
/** retry: the service said to come back later. Anything else needs a person. */
export class ServiceError extends Error { constructor(message: string, readonly retry = false) { super(message); } }
async function call(name: string, url: string, init: RequestInit): Promise<unknown> {
  let r: Response;
  try { r = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(60_000) }); } catch { throw new ServiceError(`${name} did not answer.`, true); }
  if (r.ok) return r.json();
  const why = await r.json().then((b) => String((b as { error?: unknown }).error ?? "").slice(0, 200), () => "");
  if (r.status === 401 || r.status === 403) throw new ServiceError(`${name} rejected the saved key.${why && ` ${why}`}`);
  throw new ServiceError(`${name} answered with error ${r.status}.${why && ` ${why}`}`, r.status === 429 || r.status >= 500);
}

// ---------------------------------------------------------------- VisiScan, following src/app/api/v1/scans in the visibility-scanner repository
export type VisiProfile = { name: string; url: string; industry: string; service: string; country: string; region: string; city: string; scope: "local" | "national"; locale: string; aliases: string[]; guessed?: string[] };
export type VisiState = { status: string; confirmation?: VisiProfile; report?: unknown };
export type VisiScan = { create(url: string, key: string): Promise<string>; get(id: string): Promise<VisiState>; confirm(id: string, p: VisiProfile): Promise<void> };
export function visiscan(key: string, base = process.env.VISISCAN_URL || "https://www.visiscan.app"): VisiScan {
  const send = (method: string, path: string, body?: unknown, extra = {}) => call("VisiScan", `${base}/api/v1/scans${path}`, { method, headers: { authorization: `Bearer ${key}`, "content-type": "application/json", ...extra }, body: body ? JSON.stringify(body) : undefined });
  return {
    create: async (url, id) => z.object({ scanId: z.string().regex(/^[\w-]{1,100}$/) }).parse(await send("POST", "", { url }, { "idempotency-key": id })).scanId,
    get: async (id) => z.object({ status: z.string(), confirmation: z.any().optional(), report: z.unknown().optional() }).parse(await send("GET", `/${id}`)) as VisiState,
    confirm: async (id, { guessed: _, ...p }) => { await send("POST", `/${id}/confirm`, { profile: { ...p, city: p.city || null, region: p.region || null } }); },
  };
}
const pct = z.number().min(0).max(100).transform(Math.round).nullish().catch(null);
const reportShape = z.object({
  partial: z.boolean().nullish(), measurementUnavailable: z.boolean().nullish(),
  visibility: z.object({ score: pct, sampleAdequacy: z.boolean().nullish() }).nullish(), readiness: z.object({ score: pct }).nullish(),
  provenance: z.object({ visibilityMeasured: z.boolean().nullish(), mode: z.string().nullish(), measuredAt: z.string().nullish(), enginesFailed: z.array(z.string()).nullish() }).nullish(),
  competitorBreakdown: z.array(z.object({ name: z.string(), mentionCount: z.number() })).catch([]),
  fixPlan: z.array(z.object({ signalKey: z.string(), category: z.string(), instructions: z.string(), verification: z.string().nullish() })).catch([]),
});
/** Keeps what VisiScan measured and says so when it measured nothing; a missing score is never shown as zero. */
export function readVisiReport(raw: unknown): { visibility: number | null; readiness: number | null; findings: Finding[]; limits: string[] } {
  const r = reportShape.parse(raw), measured = !r.measurementUnavailable && r.provenance?.visibilityMeasured !== false && r.provenance?.mode !== "mock";
  const human = (s: string) => { const t = s.replace(/[_-]+/g, " ").toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
  return {
    visibility: measured ? r.visibility?.score ?? null : null, readiness: r.readiness?.score ?? null,
    findings: [
      ...(r.competitorBreakdown.length ? [{ key: "visiscan:competitors", area: "AI visibility", label: "Competitors named by AI assistants", state: "seen" as const, evidence: r.competitorBreakdown.slice(0, 5).map((c) => `${c.name} (${c.mentionCount})`).join(", ") }] : []),
      ...r.fixPlan.map((f) => ({ key: `visiscan:${f.signalKey}`, area: human(f.category), label: human(f.signalKey), state: "not_seen" as const, evidence: "Listed in the VisiScan improvement plan for this scan.", advice: f.instructions.slice(0, 1000) })),
    ],
    limits: ["AI assistants answer differently each time, so scores vary between scans.", ...(measured ? [] : ["VisiScan could not measure AI visibility in this scan."]), ...(r.partial ? ["VisiScan marked this scan as partial."] : []),
      ...(r.visibility?.sampleAdequacy === false ? ["VisiScan marked the number of answers as too small for a firm score."] : []), ...(r.provenance?.enginesFailed?.length ? [`These assistants gave no answers: ${r.provenance.enginesFailed.join(", ")}.`] : [])],
  };
}

// ---------------------------------------------------------------- DataForSEO business listings
export type Found = { name: string; website: string | null; industry?: string | null; country?: string | null; region?: string | null; city?: string | null; phone?: string | null; ref?: string | null };
export type Discover = (q: { query: string; city?: string; country?: string; limit: number }) => Promise<{ items: Found[]; costMicros: number }>;
/** Highest cost expected for one request. DataForSEO reports the real cost afterwards, and only one request is made per campaign. */
export const discoveryCeiling = (limit: number) => 20_000 + limit * 1_000;
const listing = z.object({ title: z.string(), url: z.string().nullish(), domain: z.string().nullish(), category: z.string().nullish(), phone: z.string().nullish(), cid: z.string().nullish(), address_info: z.object({ city: z.string().nullish(), region: z.string().nullish(), country_code: z.string().nullish() }).nullish() });
/** Reads the account itself. DataForSEO documents this request as free, so it is the connection test. */
export async function dataforseoAccount(credentials: string, base = "https://api.dataforseo.com") {
  const r = z.object({ status_code: z.number(), status_message: z.string() }).parse(await call("DataForSEO", `${base}/v3/appendix/user_data`, { headers: { authorization: `Basic ${Buffer.from(credentials).toString("base64")}` } }));
  if (r.status_code !== 20000) throw new ServiceError(`DataForSEO: ${r.status_message.slice(0, 200)}`);
}
export function dataforseo(credentials: string, base = "https://api.dataforseo.com"): Discover {
  return async ({ query, city, country, limit }) => {
    const filters: unknown[] = [["domain", "<>", null]];
    if (country) filters.push("and", ["address_info.country_code", "=", country.toUpperCase()]);
    if (city) filters.push("and", ["address_info.city", "ilike", city]);
    const body = z.object({ tasks: z.array(z.object({ status_code: z.number(), status_message: z.string(), cost: z.number().catch(0), result: z.array(z.object({ items: z.array(z.unknown()).nullish() })).nullish() })).min(1) })
      .parse(await call("DataForSEO", `${base}/v3/business_data/business_listings/search/live`, { method: "POST", headers: { authorization: `Basic ${Buffer.from(credentials).toString("base64")}`, "content-type": "application/json" }, body: JSON.stringify([{ description: query.slice(0, 200), filters, limit }]) }));
    const t = body.tasks[0]; if (t.status_code !== 20000) throw new ServiceError(`DataForSEO: ${t.status_message.slice(0, 200)}`);
    return { costMicros: Math.round(t.cost * 1e6), items: (t.result?.[0]?.items ?? []).flatMap((x) => { const p = listing.safeParse(x); if (!p.success) return []; const i = p.data; return [{ name: i.title, website: i.url ?? (i.domain ? `https://${i.domain}` : null), industry: i.category, country: i.address_info?.country_code, region: i.address_info?.region, city: i.address_info?.city, phone: i.phone, ref: i.cid }]; }) };
  };
}
