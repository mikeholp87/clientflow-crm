import Link from "@/components/link";
import { notFound } from "next/navigation";
import { recurring } from "@/lib/deal-format";
import { RecordActions, RelatedDeals, TagEditor, TaskList, Timeline } from "@/components/crm/record-page";
import { ExternalLink, Facts, linkClass, Page, Panel } from "@/components/crm/ui";
import { CompanyAudits } from "@/components/crm/revenue";
import { listAssessments } from "@/server/revenue/assess";
import { services } from "@/server/revenue/state";
import { date, money, today } from "@/lib/format";
import { INVOICE_STATE, invoiceState } from "@/lib/billing";
import { listInvoices } from "@/server/sales/billing";
import { StartButton } from "@/components/crm/automation";
import { startable } from "@/server/automation/state";
import { Files } from "@/components/crm/service";
import { listFiles } from "@/server/service";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { listTasks, timeline, type DealRow } from "@/server/crm/records";
import { recordTags } from "@/server/crm/views";

export default async function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("contacts.read"), await params];
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const all = { ...ctx, businessId: null };
  const d = await withUser(ctx.userId, async (tx) => {
    const [c] = await tx`select c.*, p.name as parent_name, coalesce(nullif(o.full_name,''), o.email::text) as owner_name, s.name as source_name,
        array(select b.name from company_businesses x join businesses b on b.id = x.business_id where x.company_id = c.id order by b.name) as business_names
      from companies c left join companies p on p.id = c.parent_id left join profiles o on o.id = c.owner_id left join lead_sources s on s.id = c.source_id where c.id = ${id} and c.org_id = ${ctx.orgId}`;
    if (!c) return null;
    return {
      c, contacts: await tx`select id, coalesce(nullif(full_name,''), primary_email::text) as name, job_title from contacts where company_id = ${id} and archived_at is null order by lower(last_name) limit 50`,
      children: await tx`select id, name from companies where parent_id = ${id} and archived_at is null order by name`,
      deals: [...(await tx<DealRow[]>`select d.*, s.name as stage_name, s.color as stage_color from deals d join pipeline_stages s on s.id = d.stage_id where d.company_id = ${id} and d.archived_at is null order by d.created_at desc limit 50`)],
      tasks: (await listTasks(tx, all, { size: "50" }, { company_id: id })).rows, items: await timeline(tx, all, { company_id: id }), start: ctx.permissions.includes("workflows.write") ? await startable(tx, ctx, ["workflow"]) : [], tags: await recordTags(tx, "company_id", id),
      files: await listFiles(tx, { company_id: id }),
      invoices: ctx.permissions.includes("invoices.read") ? await listInvoices(tx, all, { company: id }) : [],
      audits: ctx.permissions.includes("research.read") ? { items: [...(await listAssessments(tx, ctx, { company: id }))], schedules: [...(await tx<{ kind: string; business_id: string; every_days: number }[]>`select kind, business_id, every_days from assessment_schedules where company_id = ${id}`)], visi: (await services(tx, ctx)).visi } : null,
    };
  });
  if (!d) notFound();
  const { c } = d;
  return (
    <Page title={c.name} actions={<>{d.start.length > 0 && <StartButton record={{ company_id: id }} items={d.start} />}<RecordActions entity="company" record={c as never} labels={{ parent_id: c.parent_name }} archived={!!c.archived_at} /></>}>
      {c.archived_at && <p className="rounded-lg border bg-muted px-4 py-2 text-sm">This company is archived and hidden from lists.</p>}
      <TagEditor entity="company" id={id} tags={d.tags} />
      <div className="grid gap-4 lg:grid-cols-[20rem_minmax(0,1fr)_20rem]">
        <Panel title="Details" className="self-start"><Facts items={[
          ["Website", c.website && <ExternalLink href={c.website} />], ["Domain", c.domain], ["Industry", c.industry], ["Employees", c.employee_range], ["Revenue", c.revenue_range], ["Location", [c.city, c.country].filter(Boolean).join(", ")],
          ["Phone", c.phone], ["LinkedIn", c.linkedin_url && <ExternalLink href={c.linkedin_url} />], ["Parent", c.parent_id && c.parent_name && <Link className={linkClass} href={`/companies/${c.parent_id}`}>{c.parent_name}</Link>],
          ["Subsidiaries", d.children.map((x) => <Link key={x.id} className="block hover:underline" href={`/companies/${x.id}`}>{x.name}</Link>).slice(0)], ["Businesses", c.business_names.join(", ")], ["Owner", c.owner_name], ["Source", c.source_name ?? "Not recorded"],
          ["Description", c.description], ["Created", date(c.created_at, ctx.timezone)], ...Object.entries((c.custom ?? {}) as Record<string, unknown>).map(([k, v]) => [k.replace(/_/g, " "), String(v)] as [string, string])]} />
          <p className="mt-3 text-xs text-muted-foreground">All details were entered or imported by your team. Nothing here is estimated.</p></Panel>
        <Timeline items={d.items} link={{ company_id: id }} />
        <div className="grid grid-cols-1 content-start gap-4">
          <Panel title="Contacts">{d.contacts.length === 0 ? <p className="text-sm text-muted-foreground">No contacts at this company yet.</p> : <ul className="grid grid-cols-1 gap-2 text-sm">{d.contacts.map((k) => <li key={k.id}><Link className={linkClass} href={`/contacts/${k.id}`}>{k.name}</Link>{k.job_title && <span className="block text-xs text-muted-foreground">{k.job_title}</span>}</li>)}</ul>}</Panel>
          <RelatedDeals deals={d.deals.map((x) => ({ id: x.id, title: x.title, stage_name: x.stage_name, stage_color: x.stage_color, amount: [money(x.value_minor, x.currency), recurring(x)].filter(Boolean).join(", ") }))} />
          {d.invoices.length > 0 && <Panel title="Invoices"><ul className="grid grid-cols-1 gap-2 text-sm">{d.invoices.map((i) => <li key={i.id} className="flex justify-between gap-2"><Link className={linkClass} href={`/invoices/${i.id}`}>{i.number ?? "Draft"}</Link><span className="text-muted-foreground">{INVOICE_STATE[invoiceState(i, today(ctx.timezone))]}</span><span className="tabular-nums">{money(i.total_minor, i.currency)}</span></li>)}</ul></Panel>}
          {d.audits && c.website && <CompanyAudits company={id} {...d.audits} />}
          <Files items={d.files} link={{ company_id: id }} />
          <Panel title="Open tasks"><TaskList tasks={d.tasks} link={{ company_id: id, labels: { company_id: c.name } }} /></Panel>
        </div>
      </div>
    </Page>
  );
}
