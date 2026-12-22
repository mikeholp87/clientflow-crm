import "server-only";
import postgres from "postgres";
import { withUser, type Tx } from "./db";
import { sendEmail, syncMailbox } from "./comms/email";
import { runAssessment, runSchedule } from "./revenue/assess";
import { scoreContacts } from "./revenue/leads";
import { runResearch } from "./revenue/research";
import { billSubscription } from "./sales/billing";
import { runWorkflow } from "./automation/run";
import { sendEvent } from "./automation/events";
import { runScheduled } from "./reports";
import { rollbackImport, runImportBatch } from "./crm/imports";

type Job = { id: string; org_id: string; kind: string; payload: Record<string, string>; attempts: number; max_attempts: number; run_as: string | null };
const LEASE = "5 minutes";

/** Handlers run with the queuing user's permissions, so background work can never exceed what they could do themselves. A returned number means "run me again in that many seconds". */
const handlers: Record<string, (job: Job, asUser: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>) => Promise<number | void>> = {
  "import.run": async (job, asUser) => {
    while ((await asUser((tx) => runImportBatch(tx, job.payload.import_id))) === "more");
  },
  "import.rollback": (job, asUser) => asUser((tx) => rollbackImport(tx, job.payload.import_id)),
  "email.send": (job, asUser) => sendEmail(asUser, job.payload.message_id),
  "mailbox.sync": async (job, asUser) => { await syncMailbox(asUser, job.payload.mailbox_id); },
  "assessment.run": (job, asUser) => runAssessment(asUser, job.payload.assessment_id),
  "assessment.schedule": (job, asUser) => runSchedule(asUser, job.payload.schedule_id),
  "subscription.invoice": (job, asUser) => billSubscription(asUser, job.payload.subscription_id),
  "workflow.run": (job, asUser) => runWorkflow(asUser, job.payload.run_id),
  "webhook.event": (job, asUser) => sendEvent(asUser, job.payload.delivery_id, job.attempts >= job.max_attempts),
  "report.run": (job, asUser) => runScheduled(asUser, job.org_id, job.payload.report_id),
  "research.run": (job, asUser) => runResearch(asUser, job.payload.campaign_id),
  "scores.run": async (job, asUser) => { let after: string | null = null; do { const from: string | undefined = after ?? undefined; after = await asUser((tx) => scoreContacts(tx, job.payload.org_id, { after: from })); } while (after); },
};

/** only: run just the job kinds starting with this prefix, for example "email.". */
export function createWorker(adminUrl: string, only = "") {
  const admin = postgres(adminUrl, { max: 3, onnotice: () => {} });
  const id = `${process.env.HOSTNAME ?? "worker"}-${process.pid}`;

  /** Claims and runs one due job. Returns false when the queue is empty. */
  async function runOne(): Promise<boolean> {
    // An expired lease means the previous worker died; the job becomes claimable again.
    const [job] = await admin<Job[]>`
      update background_jobs set status = 'running', attempts = attempts + 1, locked_until = now() + ${LEASE}::interval
      where id = (select id from background_jobs where ((status = 'queued' and run_at <= now()) or (status = 'running' and locked_until < now())) and starts_with(kind, ${only})
        order by run_at for update skip locked limit 1) returning id, org_id, kind, payload, attempts, max_attempts, run_as`;
    if (!job) return false;
    const renew = setInterval(() => void admin`update background_jobs set locked_until = now() + ${LEASE}::interval where id = ${job.id}`.catch(() => {}), 60_000);
    try {
      const handler = handlers[job.kind];
      if (!handler) throw new Error(`No handler for job kind "${job.kind}"`);
      if (!job.run_as) throw new Error("Job has no user to run as");
      const again = await handler(job, (fn) => withUser(job.run_as!, fn));
      if (again) { await admin`update background_jobs set status = 'queued', attempts = 0, locked_until = null, last_error = null, run_at = now() + make_interval(secs => ${again}) where id = ${job.id}`; return true; }
      await admin`update background_jobs set status = 'succeeded', finished_at = now(), locked_until = null, last_error = null where id = ${job.id}`;
    } catch (e) {
      const message = e instanceof Error ? e.message.slice(0, 500) : "Unknown error";
      const dead = job.attempts >= job.max_attempts;
      await admin`update background_jobs set status = ${dead ? "failed" : "queued"}, last_error = ${message}, locked_until = null,
        run_at = now() + make_interval(secs => ${2 ** job.attempts * 15}), finished_at = ${dead ? new Date() : null} where id = ${job.id}`;
      if (dead && job.kind.startsWith("import.")) await admin`update imports set status = 'failed', error = ${message}, finished_at = now() where id = ${job.payload.import_id}`;
      if (dead && job.kind === "assessment.run") await admin`update assessments set status = 'failed', error = 'The check could not be completed. Run it again.', completed_at = now() where id = ${job.payload.assessment_id}`;
      if (dead && job.kind === "workflow.run") await admin`update workflow_runs set status = 'failed', error = 'The run could not be completed.', finished_at = now() where id = ${job.payload.run_id} and status in ('running','waiting','approval')`;
      if (dead && job.kind === "research.run") await admin`update research_campaigns set status = 'failed', error = 'The research could not be completed.' where id = ${job.payload.campaign_id}`;
      console.error(`job ${job.id} (${job.kind}) attempt ${job.attempts} failed: ${message}`);
    } finally {
      clearInterval(renew);
    }
    return true;
  }
  let swept = 0;
  /** Queues due recurring work, once per interval however many workers run. */
  const schedule = async (seconds = 120) => {
    await admin`insert into background_jobs (org_id, kind, payload, run_as, max_attempts, dedupe_key)
      select org_id, 'mailbox.sync', jsonb_build_object('mailbox_id', id), user_id, 1, 'mailbox.sync:' || id || ':' || floor(extract(epoch from now()) / ${seconds}) from mailboxes where status = 'connected' on conflict (dedupe_key) do nothing`;
    await admin`insert into background_jobs (org_id, kind, payload, run_as, dedupe_key)
      select org_id, 'assessment.schedule', jsonb_build_object('schedule_id', id), created_by, 'assessment.schedule:' || id || ':' || next_run_at from assessment_schedules where next_run_at <= now() on conflict (dedupe_key) do nothing`;
    await admin`insert into background_jobs (org_id, kind, payload, run_as, dedupe_key)
      select s.org_id, 'subscription.invoice', jsonb_build_object('subscription_id', s.id), s.created_by, 'subscription.invoice:' || s.id || ':' || s.renews_on from subscriptions s join businesses o on o.id = s.business_id
      where s.source = 'manual' and s.status = 'active' and s.renews_on <= (now() at time zone o.timezone)::date and s.created_by is not null on conflict (dedupe_key) do nothing`;
    await admin`insert into background_jobs (org_id, kind, payload, run_as, dedupe_key)
      select org_id, 'report.run', jsonb_build_object('report_id', id), created_by, 'report.run:' || id || ':' || next_run_at from saved_reports where next_run_at <= now() on conflict (dedupe_key) do nothing`;
    await admin`select app.workflow_tick()`;
    // Old history goes once an hour. The row in worker memory is only a throttle: running it twice is harmless.
    if (Date.now() - swept > 3_600_000) { swept = Date.now(); await admin`select app.apply_retention()`; }
  };
  const heartbeat = () => admin`insert into worker_heartbeats (worker_id) values (${id}) on conflict (worker_id) do update set seen_at = now()`;
  return { runOne, heartbeat, schedule, close: () => admin.end() };
}
