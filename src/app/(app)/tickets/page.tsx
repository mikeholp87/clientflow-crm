import type { Metadata } from "next";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { Tickets } from "@/components/crm/service";
import { listTickets, productOptions, TICKET_VIEWS, ticketStats } from "@/server/service";
export const metadata: Metadata = { title: "Support tickets" };
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string; q?: string }> }) {
  const [ctx, p] = [await requireContext("tickets.read"), await searchParams], view = p.view && Object.hasOwn(TICKET_VIEWS, p.view) ? p.view : "open", q = (p.q ?? "").trim().slice(0, 100);
  return <Tickets {...await withUser(ctx.userId, async (tx) => ({ items: await listTickets(tx, ctx, { view, q }), stats: await ticketStats(tx, ctx), products: await productOptions(tx, ctx) }))} view={view} views={TICKET_VIEWS} q={q} />;
}
