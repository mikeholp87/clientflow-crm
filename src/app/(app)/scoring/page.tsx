import type { Metadata } from "next";
import { Scoring } from "@/components/crm/revenue";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { scoringConfig } from "@/server/revenue/leads";
export const metadata: Metadata = { title: "Lead scoring" };
export default async function Page() {
  const ctx = await requireContext("contacts.read");
  const d = await withUser(ctx.userId, async (tx) => {
    const biz = ctx.businessId ? tx`and exists (select 1 from contact_business_relationships r where r.contact_id = c.id and r.business_id = ${ctx.businessId})` : tx``;
    const [counts] = await tx<{ scored: number; unscored: number }[]>`select count(c.lead_score) as scored, count(*) - count(c.lead_score) as unscored from contacts c where c.org_id = ${ctx.orgId} and c.archived_at is null ${biz}`;
    return { config: await scoringConfig(tx, ctx.orgId), counts, top: [...(await tx<{ id: string; name: string; company: string | null; score: number }[]>`select c.id, coalesce(nullif(c.full_name,''), c.primary_email::text, 'Unnamed') as name, co.name as company, c.lead_score as score from contacts c left join companies co on co.id = c.company_id where c.org_id = ${ctx.orgId} and c.archived_at is null and c.lead_score is not null ${biz} order by c.lead_score desc, c.id limit 20`)] };
  });
  return <Scoring {...d} />;
}
