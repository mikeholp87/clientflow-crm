import "server-only";
import type { AsUser } from "../action";
import type { Tx } from "../db";
import { UserError } from "../errors";
import type { Scope } from "../crm/contacts";
import { ServiceError } from "../revenue/services";
import { check, next, problems, START, type Facts, type FlowNode, type Graph } from "@/lib/flow";
import { INSIDE, loadFacts, OUTSIDE, preview, scopeOf, type Deps, type Env, type Outcome, type Run } from "./steps";

const json = (tx: Tx, v: unknown) => tx.json(JSON.parse(JSON.stringify(v ?? {})));
const CRASHED = 10 * 60_000;
type Ready = { env: Env; graph: Graph } | { wait: number } | null;

const graphOf = async (tx: Tx, r: Run): Promise<Graph> => (await tx`select graph from workflow_versions where workflow_id = ${r.workflow_id} and version = ${r.version}`)[0]?.graph;
const finish = (tx: Tx, id: string, status: string, error: string | null = null) => tx`update workflow_runs set status = ${status}, error = ${error}, wait_for = null, resume_at = null, finished_at = now() where id = ${id}`;

const end = async (tx: Tx, id: string, status: string, error?: string): Promise<null> => { await finish(tx, id, status, error); return null; };

/** Saves what a step did and moves the run on. */
async function record(tx: Tx, e: Env, g: Graph, o: Outcome) {
  const waiting = o.until || o.waitFor || o.ask, r = { ...e.run, ...o.set };
  await tx`update workflow_steps set status = ${waiting && !o.until ? "running" : "done"}, output = ${json(tx, o.output)}, finished_at = ${waiting && !o.until ? null : new Date()} where id = ${e.stepId}`;
  if (o.stop) return void (await finish(tx, r.id, "succeeded"));
  const to = waiting ? e.node.id : next(g, e.node.id, o.when);
  await tx`update workflow_runs set node_id = ${to ?? e.node.id}, attempts = 0, status = ${o.ask ? "approval" : waiting ? "waiting" : "running"}, wait_for = ${o.waitFor ?? null}, resume_at = ${o.until ?? null},
    contact_id = ${r.contact_id}, company_id = ${r.company_id}, deal_id = ${r.deal_id}, data = data || ${json(tx, o.data)} where id = ${r.id}`;
  if (!to) await finish(tx, r.id, "succeeded");
}
/** Decides, under a lock, whether the run can take its next step now. */
async function prepare(tx: Tx, id: string, deps: Deps): Promise<Ready> {
  const [r] = await tx<Run[]>`select * from workflow_runs where id = ${id} and not test for update`;
  if (!r || !["running", "waiting", "approval"].includes(r.status)) return null;
  const [w] = await tx`select status from workflows where id = ${r.workflow_id}`;
  if (w?.status !== "active") return null; // paused; resuming queues it again
  const g = await graphOf(tx, r); let at = r.node_id;
  if (r.status === "waiting" && r.resume_at) { const ms = new Date(r.resume_at).getTime() - Date.now(); if (ms > 0) return { wait: Math.min(Math.ceil(ms / 1000), 7 * 86400) }; at = next(g, r.node_id!); }
  else if (r.wait_for) {
    const [m] = await tx`select status, error from email_messages where id = ${r.wait_for} union all select status, error from assessments where id = ${r.wait_for}`;
    if (m && !["sent", "completed", "failed", "canceled"].includes(m.status)) return null;
    if (m?.status !== "sent" && m?.status !== "completed") {
      const why = m?.status === "failed" ? m.error ?? "The step failed." : "The email was not sent.";
      await tx`update workflow_steps set status = 'failed', error = ${why}, finished_at = now() where run_id = ${id} and node_id = ${r.node_id}`;
      await finish(tx, id, m?.status === "failed" ? "failed" : "canceled", why);
      if (m?.status === "failed") await tx`select app.notify_run(${id}, 'A workflow stopped', ${why})`;
      return null;
    }
    await tx`update workflow_steps set status = 'done', finished_at = now() where run_id = ${id} and node_id = ${r.node_id}`;
    at = next(g, r.node_id!);
  } else if (r.status === "approval") return null;
  at ??= r.node_id === null ? next(g, START) : null;
  const node = g.nodes.find((n) => n.id === at);
  if (!node) return end(tx, id, "succeeded");
  if (r.kind === "sequence") { const why = await ineligible(tx, r); if (why) return end(tx, id, "canceled", why); }

  const [done] = await tx`select id, status, created_at from workflow_steps where run_id = ${id} and node_id = ${node.id}`;
  if (done?.status === "done") { // approved by a person
    const to = next(g, node.id); if (!to) return end(tx, id, "succeeded");
    await tx`update workflow_runs set node_id = ${to}, status = 'running' where id = ${id}`; return prepare(tx, id, deps);
  }
  let stepId = done?.id as string | undefined;
  if (done?.status === "running" && Date.now() - new Date(done.created_at).getTime() < CRASHED) return { wait: 60 }; // another worker has it
  if (done && !OUTSIDE[node.type]?.again) throw new Unsure("This step was interrupted, so it may already have happened. Check before running it again.");
  stepId ??= (await tx`insert into workflow_steps (org_id, run_id, node_id, type, status) values (${r.org_id}, ${id}, ${node.id}, ${node.type}, 'running') returning id`)[0].id as string;
  await tx`update workflow_runs set status = 'running', node_id = ${node.id}, wait_for = null, resume_at = null where id = ${id}`;
  const run = { ...r, node_id: node.id };
  return { graph: g, env: { run, node, stepId, deps, ctx: await scopeOf(tx, r), facts: await loadFacts(tx, run) } };
}
class Unsure extends UserError {}
/** A sequence also stops through database triggers; this catches anything that changed while it slept. */
async function ineligible(tx: Tx, r: Run): Promise<string | null> {
  const [c] = await tx`select c.archived_at is not null as archived, exists (select 1 from suppressions s join contact_emails e on e.org_id = s.org_id and e.email = s.email where e.contact_id = c.id and e.is_primary) as blocked,
    exists (select 1 from contact_business_relationships b where b.contact_id = c.id and b.email_consent = 'opted_out' and (${r.business_id}::uuid is null or b.business_id = ${r.business_id})) as out from contacts c where c.id = ${r.contact_id} and c.org_id = ${r.org_id}`;
  return !c ? "The contact is no longer available" : c.archived ? "The contact was archived" : c.blocked ? "The address is on the do-not-email list" : c.out ? "The contact opted out" : null;
}
function message(e: unknown): string {
  if (e instanceof UserError || e instanceof ServiceError) return e.message;
  const pg = e as { code?: string; message?: string };
  if (pg.code === "P0001") return pg.message ?? "Rejected";
  if (pg.code === "42501") return "The person who published this workflow is not allowed to do that.";
  if (pg.code?.startsWith("23") || pg.code?.startsWith("22")) return "One of the values is not valid.";
  console.error("workflow step failed:", e instanceof Error ? e.message : e);
  return "Something went wrong in this step.";
}
/** Runs a workflow until it finishes or has to wait. Returns seconds to sleep, or nothing when something else will wake it. */
export async function runWorkflow(outer: AsUser, id: string, deps: Deps = {}): Promise<number | void> {
  // The run id travels with every write, so events it causes know which workflows are already in the chain.
  const asUser: AsUser = (fn) => outer(async (tx) => { await tx`select set_config('app.workflow_run', ${id}, true)`; return fn(tx); });
  for (let i = 0; i < 200; i++) {
    let node: FlowNode | undefined;
    try {
      const outside = await asUser(async (tx) => {
        const p = await prepare(tx, id, deps);
        if (!p || "wait" in p) return p;
        node = p.env.node;
        if (OUTSIDE[node.type]) return p;
        await record(tx, p.env, p.graph, await INSIDE[node.type](tx, p.env));
        return "next" as const;
      });
      if (outside === "next") continue;
      if (!outside) return;
      if ("wait" in outside) return outside.wait;
      const o = await OUTSIDE[outside.env.node.type].run(asUser, outside.env);
      await asUser(async (tx) => {
        const [r] = await tx`select status from workflow_runs where id = ${id} for update`; // canceled while the call was out
        if (r?.status === "running") return record(tx, outside.env, outside.graph, o);
        await tx`update workflow_steps set status = 'done', output = ${json(tx, o.output)}, finished_at = now() where id = ${outside.env.stepId}`;
        if (o.waitFor) await tx`delete from email_messages where id = ${o.waitFor} and status = 'draft'`;
      });
    } catch (e) {
      const again = await asUser((tx) => failed(tx, id, node, e));
      if (again === "next") continue;
      return again;
    }
  }
}
/** Tries again only when it is certain nothing happened: the whole step was rolled back, or the other side refused it. */
async function failed(tx: Tx, id: string, node: FlowNode | undefined, e: unknown): Promise<number | "next" | void> {
  const [r] = await tx<Run[]>`select * from workflow_runs where id = ${id} for update`;
  if (!r || !["running", "waiting", "approval"].includes(r.status)) return;
  const at = node?.id ?? r.node_id, why = message(e), code = (e as { code?: string }).code;
  const passing = e instanceof ServiceError ? e.retry : !(e instanceof UserError) && !!node && !OUTSIDE[node.type] && !(code && /^(22|23|42|P0)/.test(code));
  if (passing && r.attempts < Math.min(5, Number(node?.config.retries || "2"))) {
    await tx`delete from workflow_steps where run_id = ${id} and node_id = ${at}`;
    await tx`update workflow_runs set attempts = attempts + 1, node_id = ${at}, status = 'running', wait_for = null, resume_at = null, error = ${why} where id = ${id}`;
    return 2 ** r.attempts * 60;
  }
  if (at) await tx`insert into workflow_steps (org_id, run_id, node_id, type, status, error, finished_at) values (${r.org_id}, ${id}, ${at}, ${node?.type ?? "unknown"}, 'failed', ${why}, now()) on conflict (run_id, node_id) do update set status = 'failed', error = excluded.error, finished_at = now()`;
  const to = node?.config.on_error === "continue" && !(e instanceof Unsure) ? next(await graphOf(tx, r), node.id) : null;
  if (to) { await tx`update workflow_runs set node_id = ${to}, status = 'running', wait_for = null, resume_at = null, attempts = 0 where id = ${id}`; return "next"; }
  await tx`update workflow_runs set node_id = ${at} where id = ${id}`;
  await finish(tx, id, "failed", why);
  await tx`select app.notify_run(${id}, 'A workflow stopped', ${why})`;
}

/** Walks the unpublished draft against a real record. Conditions are answered for real; everything else only reports what it would do. */
export async function testWorkflow(tx: Tx, ctx: Scope, i: { workflow_id: string; contact_id: string | null; company_id: string | null; deal_id: string | null; payload: unknown }): Promise<string> {
  const [w] = await tx`select * from workflows where id = ${i.workflow_id} and org_id = ${ctx.orgId}`;
  if (!w) throw new UserError("Workflow not found.");
  const g = w.draft as Graph, wrong = problems(g, w.kind);
  if (wrong.length) throw new UserError(wrong[0].message);
  const [d] = i.deal_id ? await tx`select primary_contact_id, company_id, business_id from deals where id = ${i.deal_id} and org_id = ${ctx.orgId}` : [];
  const [run] = await tx<Run[]>`insert into workflow_runs (org_id, workflow_id, business_id, kind, version, graph, test, event, event_key, data, contact_id, company_id, deal_id, run_as)
    values (${ctx.orgId}, ${w.id}, ${w.business_id ?? d?.business_id ?? ctx.businessId ?? ctx.businesses[0]?.id ?? null}, ${w.kind}, 0, ${json(tx, g)}, true, ${g.trigger}, ${`test:${crypto.randomUUID()}`}, ${json(tx, i.payload ? { payload: i.payload } : {})}, ${i.contact_id ?? d?.primary_contact_id ?? null}, ${i.company_id ?? d?.company_id ?? null}, ${i.deal_id}, ${ctx.userId}) returning *`;
  const facts: Facts = await loadFacts(tx, run), scope = await scopeOf(tx, run);
  for (let at = next(g, START); at;) {
    const node = g.nodes.find((n) => n.id === at)!, yes = node.type === "condition" && check(facts, node.config);
    const output = node.type === "condition" ? { answer: yes ? "Yes" : "No", value: facts[node.config.field] ?? null } : preview({ run, node, ctx: scope, facts, stepId: "", deps: {} });
    await tx`insert into workflow_steps (org_id, run_id, node_id, type, status, output, finished_at) values (${ctx.orgId}, ${run.id}, ${node.id}, ${node.type}, ${node.type === "condition" ? "done" : "skipped"}, ${json(tx, output)}, now())`;
    if (node.type === "stop") break;
    at = next(g, node.id, node.type === "condition" ? (yes ? "yes" : "no") : undefined);
  }
  await finish(tx, run.id, "succeeded");
  return run.id;
}
