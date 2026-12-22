import Link from "@/components/link";
import { notFound } from "next/navigation";
import { recurring } from "@/lib/deal-format";
import { RecordActions, StagePicker, TagEditor, TaskList, Timeline } from "@/components/crm/record-page";
import { Facts, linkClass, Page, Panel } from "@/components/crm/ui";
import { PRIORITY } from "@/lib/constants";
import { ago, date, money } from "@/lib/format";
import { StartButton } from "@/components/crm/automation";
import { startable } from "@/server/automation/state";
import { ProjectUpdates } from "@/components/crm/service";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { getDeal, listTasks, timeline } from "@/server/crm/records";
import { NewProposal } from "@/components/crm/revenue";
import { services } from "@/server/revenue/state";
import { recordTags } from "@/server/crm/views";

const duration = (s: number | null) => (s === null ? "" : s < 3600 ? "under an hour" : s < 86400 ? `${Math.round(s / 3600)} hours` : `${Math.round(s / 86400)} days`);
export default async function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("deals.read"), await params];
  const all = { ...ctx, businessId: null };
  const d = await withUser(ctx.userId, async (tx) => {
    const deal = await getDeal(tx, ctx, id);
    if (!deal) return null;
    return {
      deal, stages: [...(await tx<{ id: string; name: string; kind: string; color: string }[]>`select id, name, kind, color from pipeline_stages where pipeline_id = ${deal.pipeline_id} order by position`)],
      history: await tx`select h.id, h.from_stage, h.to_stage, h.seconds_in_previous, h.created_at, coalesce(nullif(p.full_name,''), p.email::text) as actor from deal_stage_history h left join profiles p on p.id = h.actor_id where h.deal_id = ${id} order by h.id desc`,
      updates: [...(await tx<{ id: string; body: string; author: string | null; created_at: Date }[]>`select u.id, u.body, u.created_at, coalesce(nullif(p.full_name,''), p.email::text) as author from project_updates u left join profiles p on p.id = u.created_by where u.deal_id = ${id} order by u.created_at desc`)],
      tasks: (await listTasks(tx, all, { size: "50" }, { deal_id: id })).rows, items: await timeline(tx, all, { deal_id: id }), start: ctx.permissions.includes("workflows.write") ? await startable(tx, ctx, ["workflow"]) : [], tags: await recordTags(tx, "deal_id", id), ai: (await services(tx, ctx)).ai,
    };
  });
  if (!d) notFound();
  const { deal } = d;
  const link = { deal_id: id, business_id: deal.business_id };
  return (
    <Page title={deal.title} actions={<><NewProposal business={deal.business_id} deal={id} ai={d.ai} />{d.start.length > 0 && <StartButton record={{ deal_id: id }} items={d.start} />}<RecordActions entity="deal" record={deal as never} labels={{ company_id: deal.company_name, primary_contact_id: deal.contact_name }} archived={!!deal.archived_at} /></>}>
      {deal.stalled && <p className="rounded-lg border border-warning/50 bg-warning/10 px-4 py-2 text-sm">No activity since {date(deal.last_activity_at, ctx.timezone)}. This deal is stalled.</p>}
      <StagePicker deal={deal} stages={d.stages} />
      <TagEditor entity="deal" id={id} tags={d.tags} />
      <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)_20rem]">
        <Panel title="Details" className="self-start"><Facts items={[
          ["One-time value", money(deal.value_minor, deal.currency)], ["Recurring", recurring(deal)], ["Business", ctx.businesses.find((b) => b.id === deal.business_id)?.name], ["Company", deal.company_id && deal.company_name && <Link className={linkClass} href={`/companies/${deal.company_id}`}>{deal.company_name}</Link>],
          ["Contact", deal.primary_contact_id && deal.contact_name && <Link className={linkClass} href={`/contacts/${deal.primary_contact_id}`}>{deal.contact_name}</Link>], ["Owner", deal.owner_name], ["Priority", PRIORITY[deal.priority as keyof typeof PRIORITY]],
          ["Next action", deal.next_action], ["Action due", date(deal.next_action_at, ctx.timezone, true)], ["Expected close", date(deal.expected_close_on, ctx.timezone)], ["Closed", date(deal.closed_at, ctx.timezone)], ...(deal.lost_reason ? [["Lost reason", deal.lost_reason] as [string, string]] : []),
          ["In stage since", ago(deal.stage_entered_at)], ["Created", date(deal.created_at, ctx.timezone)], ...Object.entries(deal.custom ?? {}).map(([k, v]) => [k.replace(/_/g, " "), String(v)] as [string, string])]} /></Panel>
        <Timeline items={d.items} link={link} />
        <div className="grid grid-cols-1 content-start gap-4">
          <Panel title="Open tasks"><TaskList tasks={d.tasks} link={{ ...link, contact_id: deal.primary_contact_id, company_id: deal.company_id, labels: { contact_id: deal.contact_name, company_id: deal.company_name } }} /></Panel>
          <ProjectUpdates deal={id} status={deal.project_status} items={d.updates} />
          <Panel title="Stage history"><ol className="grid grid-cols-1 gap-2.5 text-sm">{d.history.map((h) => <li key={h.id}><span className="font-medium">{h.to_stage}</span>{h.from_stage && <span className="text-muted-foreground"> after {duration(h.seconds_in_previous)} in {h.from_stage}</span>}<span className="block text-xs text-muted-foreground">{date(h.created_at, ctx.timezone, true)}, {h.actor ?? "System"}</span></li>)}</ol></Panel>
        </div>
      </div>
    </Page>
  );
}
