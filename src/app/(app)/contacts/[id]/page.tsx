import Link from "@/components/link";
import { notFound, redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { recurring } from "@/lib/deal-format";
import { RecordActions, RelatedDeals, Relationships, TagEditor, TaskList, Timeline, type Relationship } from "@/components/crm/record-page";
import { ExternalLink, Facts, linkClass, Page, Panel } from "@/components/crm/ui";
import { LEAD_STATUS, LIFECYCLE } from "@/lib/constants";
import { ago, date, money } from "@/lib/format";
import { ContactPortal, Files, TicketList } from "@/components/crm/service";
import { listAccess, listFiles, listTickets } from "@/server/service";
import { EmailContact } from "@/components/crm/comms";
import { AiEmail, ScorePanel } from "@/components/crm/revenue";
import { scoreHistory } from "@/server/revenue/leads";
import { services } from "@/server/revenue/state";
import { mailboxesAndTemplates } from "@/server/comms/email";
import { StartButton } from "@/components/crm/automation";
import { startable } from "@/server/automation/state";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listTasks, timeline, type DealRow } from "@/server/crm/records";
import { recordTags } from "@/server/crm/views";

export default async function ContactPage({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("contacts.read"), await params];
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => {
    const [c] = await tx`select c.*, co.name as company_name, coalesce(nullif(o.full_name,''), o.email::text) as owner_name, s.name as source_name,
        array(select email::text from contact_emails e where e.contact_id = c.id order by is_primary desc, created_at, id) as emails,
        array(select phone from contact_phones p where p.contact_id = c.id order by created_at, id) as phones
      from contacts c left join companies co on co.id = c.company_id left join profiles o on o.id = c.owner_id left join lead_sources s on s.id = c.source_id
      where c.id = ${id} and c.org_id = ${ctx.orgId}`;
    if (!c) return null;
    return {
      c, relationships: [...(await tx<Relationship[]>`select business_id, relationship, email_consent, consent_source, started_at from contact_business_relationships where contact_id = ${id} order by started_at`)],
      deals: [...(await tx<DealRow[]>`select d.*, s.name as stage_name, s.color as stage_color from deals d join pipeline_stages s on s.id = d.stage_id where d.archived_at is null
        and (d.primary_contact_id = ${id} or exists (select 1 from deal_contacts x where x.deal_id = d.id and x.contact_id = ${id})) order by d.created_at desc`)],
      tasks: (await listTasks(tx, { ...ctx, businessId: null }, { size: "50" }, { contact_id: id })).rows,
      items: await timeline(tx, { ...ctx, businessId: null }, { contact_id: id }), start: ctx.permissions.includes("workflows.write") ? await startable(tx, ctx, ["sequence", "workflow"]) : [], tags: await recordTags(tx, "contact_id", id), mail: ctx.permissions.includes("email.write") ? await mailboxesAndTemplates(tx, ctx) : null, scores: await scoreHistory(tx, id), ai: (await services(tx, ctx)).ai,
      files: await listFiles(tx, { contact_id: id }), access: await listAccess(tx, ctx, id), tickets: ctx.permissions.includes("tickets.read") ? await listTickets(tx, ctx, { contact: id }) : null,
      visits: ctx.permissions.includes("marketing.read") ? await tx`select v.id, v.occurred_at, v.source, v.referrer, v.landing_page, v.video, v.article, c.name as campaign from attribution_events v left join campaigns c on c.id = v.campaign_id where v.contact_id = ${id} order by v.occurred_at limit 20` : [],
    };
  });
  if (!d) notFound();
  const { c } = d;
  if (c.merged_into) redirect(`/contacts/${c.merged_into}`);
  const won = new Map<string, number>();
  for (const x of d.deals) if (x.status === "won") won.set(x.currency, (won.get(x.currency) ?? 0) + x.value_minor);
  const labels = { company_id: c.company_name as string | null };
  const link = { contact_id: id, company_id: c.company_id, labels: { ...labels, contact_id: c.full_name || c.primary_email } };
  const fields = Object.entries((c.custom ?? {}) as Record<string, unknown>);
  return (
    <Page title={c.full_name || c.primary_email || "Unnamed contact"} actions={<>
      {ctx.permissions.includes("contacts.delete") && ctx.orgWide && !c.archived_at && <Button variant="outline" size="sm" nativeButton={false} render={<Link href={`/contacts/duplicates?contact=${id}`} />}>Merge</Button>}
      {d.mail && !c.archived_at && <EmailContact contact={id} {...d.mail} />}
      {d.mail && d.ai && !c.archived_at && <AiEmail contact={id} mailboxes={d.mail.mailboxes} />}
      {d.start.length > 0 && <StartButton record={{ contact_id: id }} items={d.start} />}<RecordActions entity="contact" record={c as never} labels={labels} archived={!!c.archived_at} /></>}>
      {c.archived_at && <p className="rounded-lg border bg-muted px-4 py-2 text-sm">This contact is archived and hidden from lists.</p>}
      <TagEditor entity="contact" id={id} tags={d.tags} />
      <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)_20rem]">
        <div className="grid grid-cols-1 content-start gap-4">
          <Panel title="Details"><Facts items={[
            ["Email", c.emails.length ? c.emails.map((e: string) => <a key={e} className="block text-primary hover:underline" href={`mailto:${encodeURIComponent(e)}`}>{e}</a>) : null],
            ["Phone", c.phones.map((p: string) => <span key={p} className="block">{p}</span>).slice(0, 5)],
            ["Company", c.company_id && c.company_name && <Link className={linkClass} href={`/companies/${c.company_id}`}>{c.company_name}</Link>], ["Job title", c.job_title],
            ["Lifecycle", LIFECYCLE[c.lifecycle_stage as keyof typeof LIFECYCLE]], ["Lead status", LEAD_STATUS[c.lead_status as keyof typeof LEAD_STATUS]], ["Lead score", c.lead_score ?? "Not scored yet"],
            ["Source", c.source_name ?? "Not recorded"], ["Owner", c.owner_name], ["Last contacted", ago(c.last_contacted_at)], ["Next follow-up", date(c.next_follow_up_at, ctx.timezone, true)],
            ["Website", c.website && <ExternalLink href={c.website} />], ["LinkedIn", c.linkedin_url && <ExternalLink href={c.linkedin_url} />], ["Location", [c.city, c.country].filter(Boolean).join(", ")], ["Time zone", c.timezone], ["Language", c.language],
            ["Won deal value", [...won].map(([cur, v]) => money(v, cur)).join(" + ") || "None"], ["Created", date(c.created_at, ctx.timezone)],
            ...fields.map(([k, v]) => [k.replace(/_/g, " "), String(v)] as [string, string])]} /></Panel>
        </div>
        <Timeline items={d.items} link={{ contact_id: id }} />
        <div className="grid grid-cols-1 content-start gap-4">
          <ScorePanel contact={id} history={d.scores} />
          <Relationships contactId={id} items={d.relationships} />
          <Panel title="Open tasks"><TaskList tasks={d.tasks} link={link} /></Panel>
          <RelatedDeals deals={d.deals.map((x) => ({ id: x.id, title: x.title, stage_name: x.stage_name, stage_color: x.stage_color, amount: [money(x.value_minor, x.currency), recurring(x)].filter(Boolean).join(", ") }))} />
          {d.tickets && <TicketList items={d.tickets} />}
          {!c.archived_at && <ContactPortal contact={id} emails={c.emails} hasCompany={!!c.company_id} access={d.access} />}
          <Files items={d.files} link={{ contact_id: id }} />
          {d.visits.length > 0 && <Panel title="Known visits"><ol className="grid grid-cols-1 gap-2 text-sm">{d.visits.map((v) => <li key={v.id}><span className="font-medium">{v.source ?? v.referrer ?? "Direct or not shared"}</span>{v.campaign && `, ${v.campaign}`}<span className="block text-xs break-all text-muted-foreground">{date(v.occurred_at, ctx.timezone, true)}{[v.landing_page, v.video, v.article].filter(Boolean).map((x) => `, ${x}`)}</span></li>)}</ol></Panel>}
        </div>
      </div>
    </Page>
  );
}
