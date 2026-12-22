import { notFound, redirect } from "next/navigation";
import { MergePreview, type MergeSide } from "@/components/crm/import-wizard";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export default async function Merge({ searchParams }: { searchParams: Promise<{ a?: string; b?: string }> }) {
  const [ctx, { a = "", b = "" }] = [await requireContext("contacts.delete"), await searchParams];
  if (!ctx.orgWide) redirect("/forbidden");
  if (![a, b].every((x) => /^[0-9a-f-]{36}$/i.test(x)) || a === b) notFound();
  const rows = await withUser(ctx.userId, (tx) => tx<MergeSide[]>`select c.*, co.name as company_id_label, coalesce(nullif(o.full_name,''), o.email::text) as owner_id_label, s.name::text as source_id_label,
      array(select email::text from contact_emails e where e.contact_id = c.id order by is_primary desc) as emails, array(select phone from contact_phones p where p.contact_id = c.id) as phones,
      jsonb_build_object('deals', (select count(*) from deals where primary_contact_id = c.id), 'tasks', (select count(*) from tasks where contact_id = c.id), 'notes', (select count(*) from notes where contact_id = c.id), 'activities', (select count(*) from activities where contact_id = c.id)) as counts
    from contacts c left join companies co on co.id = c.company_id left join profiles o on o.id = c.owner_id left join lead_sources s on s.id = c.source_id where c.id = any(${[a, b]}) and c.org_id = ${ctx.orgId} and c.archived_at is null`);
  const [x, y] = [rows.find((r) => r.id === a), rows.find((r) => r.id === b)];
  if (!x || !y) notFound();
  return <MergePreview a={x} b={y} />;
}
