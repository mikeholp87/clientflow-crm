import "server-only";
import type { AsUser } from "../action";
import type { Tx } from "../db";
import { UserError } from "../errors";
import type { Scope } from "../crm/contacts";
import type { Finding } from "@/lib/findings";
import { readVisiReport, secretFor, ServiceError, visiscan, type VisiProfile, type VisiScan } from "./services";
import { checkSite } from "./site";
import { FetchError, fetchPublic, type Fetcher } from "./web";

export type Assessment = {
  id: string; org_id: string; business_id: string; company_id: string | null; prospect_id: string | null; kind: "site" | "visiscan"; url: string; status: "queued" | "running" | "needs_confirmation" | "completed" | "failed";
  external_id: string | null; confirmation: VisiProfile | null; visibility_score: number | null; readiness_score: number | null; findings: Finding[]; limits: string[]; error: string | null; created_by: string | null; created_at: Date; completed_at: Date | null;
};
export type AssessmentRow = Assessment & { name: string };
export const listAssessments = (tx: Tx, ctx: Scope, f: { id?: string; company?: string; status?: string } = {}) => tx<AssessmentRow[]>`
  select a.id, a.org_id, a.business_id, a.company_id, a.prospect_id, a.kind, a.url, a.status, a.external_id, a.confirmation, a.visibility_score, a.readiness_score, a.findings, a.limits, a.error, a.created_by, a.created_at, a.completed_at, coalesce(c.name, p.name) as name
  from assessments a left join companies c on c.id = a.company_id left join prospects p on p.id = a.prospect_id
  where a.org_id = ${ctx.orgId} ${ctx.businessId && !f.id && !f.company ? tx`and a.business_id = ${ctx.businessId}` : tx``} ${f.id ? tx`and a.id = ${f.id}` : tx``} ${f.company ? tx`and a.company_id = ${f.company}` : tx``} order by a.created_at desc limit 200`;

export async function queueAssessment(tx: Tx, orgId: string, i: { business_id: string; company_id?: string | null; prospect_id?: string | null; kind: "site" | "visiscan" }): Promise<string> {
  const [t] = i.company_id ? await tx`select website, domain from companies where id = ${i.company_id} and org_id = ${orgId}` : await tx`select website, domain from prospects where id = ${i.prospect_id ?? null} and org_id = ${orgId}`;
  const url = t?.website ?? (t?.domain ? `https://${t.domain}` : null);
  if (!url) throw new UserError("Add a website first.");
  const [{ is_demo }] = await tx`select is_demo from organizations where id = ${orgId}`;
  if (is_demo) throw new UserError("Demonstration workspaces do not check real websites.");
  const [{ id }] = await tx`insert into assessments (org_id, business_id, company_id, prospect_id, kind, url) values (${orgId}, ${i.business_id}, ${i.company_id ?? null}, ${i.prospect_id ?? null}, ${i.kind}, ${url}) returning id`;
  await enqueue(tx, orgId, "assessment.run", { assessment_id: id });
  return id;
}
export const enqueue = (tx: Tx, org: string, kind: string, payload: Record<string, string>, attempts = 5) => tx`insert into background_jobs (org_id, kind, payload, run_as, max_attempts) values (${org}, ${kind}, ${tx.json(payload)}, auth.uid(), ${attempts})`;

const POLL = 20, GIVE_UP = 3 * 3600_000;
/** Returns seconds to wait when an outside scan is still running. */
export async function runAssessment(asUser: AsUser, id: string, deps: { fetcher?: Fetcher; visi?: VisiScan } = {}): Promise<number | void> {
  const [a] = await asUser((tx) => tx<Assessment[]>`update assessments set status = 'running' where id = ${id} and status in ('queued','running') returning *`);
  if (!a) return;
  const fail = (m: string) => asUser(async (tx) => { await tx`update assessments set status = 'failed', error = ${m.slice(0, 500)}, completed_at = now() where id = ${id}`; });
  try {
    if (a.kind === "site") {
      const r = await checkSite(a.url, deps.fetcher ?? fetchPublic);
      await asUser(async (tx) => { await tx`update assessments set status = 'completed', url = ${r.url}, findings = ${tx.json(r.findings)}, limits = ${tx.json(r.limits)}, error = null, completed_at = now() where id = ${id}`; });
      return;
    }
    if (Date.now() - new Date(a.created_at).getTime() > GIVE_UP * (a.confirmation ? 24 : 1)) return await fail("VisiScan did not finish in time. Run it again.");
    const api = deps.visi ?? visiscan(await secretFor(asUser, a.org_id, "visiscan"));
    if (!a.external_id) { const scan = await api.create(a.url, id); await asUser(async (tx) => { await tx`update assessments set external_id = ${scan} where id = ${id}`; }); return POLL; }
    const s = await api.get(a.external_id);
    if (s.status === "FAILED") return await fail("VisiScan could not complete this scan.");
    if (s.status === "AWAITING_CONFIRMATION" && s.confirmation && !a.confirmation) return await asUser(async (tx) => {
      await tx`update assessments set status = 'needs_confirmation', confirmation = ${tx.json(s.confirmation as never)} where id = ${id}`;
      await tx`select app.notify_self(${a.org_id}, 'VisiScan needs your confirmation', ${a.url}, ${`/audits/${id}`})`;
    });
    if (s.status !== "COMPLETE" || !s.report) return POLL;
    const r = readVisiReport(s.report);
    await asUser(async (tx) => { await tx`update assessments set status = 'completed', visibility_score = ${r.visibility}, readiness_score = ${r.readiness}, findings = ${tx.json(r.findings)}, limits = ${tx.json(r.limits)}, raw = ${tx.json(s.report as never)}, error = null, completed_at = now() where id = ${id}`; });
  } catch (e) {
    if (e instanceof ServiceError && e.retry) throw e;
    if (e instanceof ServiceError || e instanceof FetchError || e instanceof UserError) return await fail(e.message);
    if ((e as { name?: string }).name === "ZodError") return await fail("The service returned a result this version cannot read.");
    throw e;
  }
}
export async function confirmAssessment(asUser: AsUser, id: string, profile: VisiProfile, visi?: VisiScan) {
  const [a] = await asUser((tx) => tx<Assessment[]>`select * from assessments where id = ${id} and status = 'needs_confirmation'`);
  if (!a?.external_id) throw new UserError("This scan is not waiting for confirmation.");
  try { await (visi ?? visiscan(await secretFor(asUser, a.org_id, "visiscan"))).confirm(a.external_id, { ...profile, url: a.confirmation!.url }); }
  catch (e) { if (e instanceof ServiceError) throw new UserError(e.message); throw e; }
  await asUser(async (tx) => { await tx`update assessments set status = 'running', confirmation = ${tx.json({ ...profile, url: a.confirmation!.url })} where id = ${id}`; await enqueue(tx, a.org_id, "assessment.run", { assessment_id: id }); });
}
/** Creates the due assessment and moves the schedule forward in one transaction, so a retry cannot run it twice. */
export const runSchedule = (asUser: AsUser, id: string) => asUser(async (tx) => {
  const [s] = await tx`update assessment_schedules set next_run_at = now() + make_interval(days => every_days) where id = ${id} and next_run_at <= now() returning *`;
  if (s) await queueAssessment(tx, s.org_id, { business_id: s.business_id, company_id: s.company_id, kind: s.kind });
});
