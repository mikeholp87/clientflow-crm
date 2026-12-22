import type { Metadata } from "next";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { notFound } from "next/navigation";
import { TicketPage } from "@/components/crm/service";
import { mailboxesAndTemplates } from "@/server/comms/email";
import { isUuid } from "@/server/marketing";
import { services } from "@/server/revenue/state";
import { listTickets, pendingEmails, productOptions, ticketMessages } from "@/server/service";
export const metadata: Metadata = { title: "Ticket" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("tickets.read"), await params];
  if (!isUuid(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => {
    const [t] = await listTickets(tx, ctx, { id });
    return t && { t, messages: await ticketMessages(tx, id), pending: await pendingEmails(tx, t.thread_id), mailboxes: (await mailboxesAndTemplates(tx, ctx)).mailboxes, products: await productOptions(tx, ctx), ai: (await services(tx, ctx)).ai,
      portal: (await tx`select 1 from portal_access where contact_id = ${t.contact_id} and business_id = ${t.business_id} and revoked_at is null and accepted_at is not null`).length > 0 };
  });
  if (!d) notFound();
  return <TicketPage key={d.t.id} {...d} />;
}
