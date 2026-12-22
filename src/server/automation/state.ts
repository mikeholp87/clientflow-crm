import "server-only";
import type { Tx } from "../db";
import type { Scope } from "../crm/contacts";
import type { Graph } from "@/lib/flow";

export type WorkflowRow = { id: string; kind: "workflow" | "sequence"; name: string; description: string; business_id: string | null; status: "draft" | "active" | "paused"; version: number; trigger: string | null; draft: Graph; daily_limit: number; minutes_saved: number | null; limited_at: Date | null; next_run_at: Date | null; publisher: string | null; changed: boolean; waiting: number; ok: number; failed: number; last_run: Date | null };
/** Test runs are left out of the counts. */
export const listWorkflows = async (tx: Tx, ctx: Scope, kind: string, id?: string): Promise<WorkflowRow[]> => [...(await tx<WorkflowRow[]>`select w.id, w.kind, w.name, w.description, w.business_id, w.status, w.version, w.trigger, w.draft, w.daily_limit, w.minutes_saved::float8 as minutes_saved, case when w.limited_at > now() - interval '1 day' then w.limited_at end as limited_at, w.next_run_at, coalesce(nullif(p.full_name,''), p.email::text) as publisher,
    w.version > 0 and w.draft is distinct from (select v.graph from workflow_versions v where v.workflow_id = w.id and v.version = w.version) as changed, r.waiting, r.ok, r.failed, r.last_run
  from workflows w left join profiles p on p.id = w.run_as, lateral (select count(*) filter (where status in ('running','waiting','approval'))::int as waiting, count(*) filter (where status = 'succeeded' and created_at > now() - interval '30 days')::int as ok,
    count(*) filter (where status = 'failed' and created_at > now() - interval '30 days')::int as failed, max(created_at) as last_run from workflow_runs x where x.workflow_id = w.id and not x.test) r
  where w.org_id = ${ctx.orgId} and w.kind = ${kind} ${id ? tx`and w.id = ${id}` : ctx.businessId ? tx`and (w.business_id = ${ctx.businessId} or w.business_id is null)` : tx``} order by lower(w.name)`)];
export type Version = { version: number; created_at: Date; by: string | null };
export const versions = async (tx: Tx, id: string): Promise<Version[]> => [...(await tx<Version[]>`select v.version, v.created_at, coalesce(nullif(p.full_name,''), p.email::text) as by from workflow_versions v left join profiles p on p.id = v.created_by where v.workflow_id = ${id} order by v.version desc limit 50`)];
export type RunRow = { id: string; workflow_id: string; workflow: string; kind: string; status: string; test: boolean; event: string; version: number; error: string | null; contact_id: string | null; contact: string | null; company_id: string | null; company: string | null; deal_id: string | null; deal: string | null; node_id: string | null; wait_for: string | null; resume_at: Date | null; created_at: Date; finished_at: Date | null; data: Record<string, unknown>; graph: Graph | null };
export const RUN_VIEWS = { all: "All", open: "In progress", approval: "Needs approval", failed: "Failed", test: "Tests" } as const;
export const listRuns = async (tx: Tx, ctx: Scope, f: { view?: string; workflow?: string; id?: string } = {}): Promise<RunRow[]> => [...(await tx<RunRow[]>`select r.id, r.workflow_id, w.name as workflow, r.kind, r.status, r.test, r.event, r.version, r.error, r.contact_id, coalesce(nullif(c.full_name,''), c.primary_email::text) as contact, r.company_id, co.name as company, r.deal_id, d.title as deal,
    r.node_id, r.wait_for, r.resume_at, r.created_at, r.finished_at, ${f.id ? tx`r.data, coalesce(r.graph, v.graph) as graph` : tx`'{}'::jsonb as data, null as graph`}
  from workflow_runs r join workflows w on w.id = r.workflow_id left join contacts c on c.id = r.contact_id left join companies co on co.id = r.company_id left join deals d on d.id = r.deal_id left join workflow_versions v on v.workflow_id = r.workflow_id and v.version = r.version
  where r.org_id = ${ctx.orgId} ${f.id ? tx`and r.id = ${f.id}` : tx``} ${f.workflow ? tx`and r.workflow_id = ${f.workflow}` : ctx.businessId && !f.id ? tx`and r.business_id = ${ctx.businessId}` : tx``}
    ${f.view === "open" ? tx`and r.status in ('running','waiting','approval')` : f.view === "approval" ? tx`and r.status = 'approval'` : f.view === "failed" ? tx`and r.status = 'failed'` : tx``} ${f.id ? tx`` : f.view === "test" ? tx`and r.test` : tx`and not r.test`}
  order by r.created_at desc limit 100`)];
export type StepRow = { node_id: string; type: string; status: string; output: Record<string, unknown>; error: string | null; created_at: Date; finished_at: Date | null };
export const runSteps = async (tx: Tx, id: string): Promise<StepRow[]> => [...(await tx<StepRow[]>`select node_id, type, status, output, error, created_at, finished_at from workflow_steps where run_id = ${id} order by created_at, id`)];
export type Target = { id: string; kind: "webhook" | "n8n"; name: string; url: string; business_id: string | null; last_ok_at: Date | null; last_error: string | null; events: string[] };
export const listTargets = async (tx: Tx, ctx: Scope): Promise<Target[]> => [...(await tx<Target[]>`select id, kind, name, url, business_id, last_ok_at, last_error, events from webhook_targets where org_id = ${ctx.orgId} order by lower(name)`)];
export type Startable = { id: string; name: string; kind: "workflow" | "sequence" };
/** Published workflows and sequences a person can start by hand. */
export const startable = async (tx: Tx, ctx: Scope, kinds: string[]): Promise<Startable[]> => [...(await tx<Startable[]>`select id, name, kind from workflows where org_id = ${ctx.orgId} and status = 'active' and trigger = 'manual' and kind = any(${kinds}) order by kind, lower(name)`)];
