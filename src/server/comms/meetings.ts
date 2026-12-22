import "server-only";
import type { Tx } from "../db";
import type { Scope } from "../crm/contacts";
export type Meeting = { id: string; title: string; business_id: string; contact_id: string | null; contact_name: string | null; starts_at: Date; ends_at: Date; location: string | null; notes: string; status: string; source: string };
export const listMeetings = (tx: Tx, ctx: Scope, from: Date, to: Date): Promise<Meeting[]> => tx<Meeting[]>`select m.*, coalesce(nullif(c.full_name,''), c.primary_email::text) as contact_name from meetings m left join contacts c on c.id = m.contact_id
  where m.org_id = ${ctx.orgId} ${ctx.businessId ? tx`and m.business_id = ${ctx.businessId}` : tx``} and m.starts_at >= ${from} and m.starts_at < ${to} order by m.starts_at limit 500`;
