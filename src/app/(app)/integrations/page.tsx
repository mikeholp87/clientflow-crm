import type { Metadata } from "next";
import { Integrations, type Endpoint } from "@/components/crm/comms";
import type { Mailbox } from "@/server/comms/email";
import { googleConfigured } from "@/server/comms/providers";
import { requireContext } from "@/server/context";
import { ServiceKeys } from "@/components/crm/revenue";
import { WordPress } from "@/components/crm/marketing";
import { StripePanel, type StripeAccount } from "@/components/crm/sales";
import { AI_MODELS } from "@/server/revenue/ai";
import { services } from "@/server/revenue/state";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Integrations" };
const NOTICE: Record<string, string> = { google: "Google could not be connected. Try again.", scopes: "Google was not connected because some of the requested access was not granted." };
export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string; connected?: string }> }) {
  const [ctx, p] = [await requireContext("email.read"), await searchParams];
  const d = await withUser(ctx.userId, async (tx) => ({ mailboxes: [...(await tx<Mailbox[]>`select * from mailboxes where org_id = ${ctx.orgId} order by created_at`)], endpoints: [...(await tx<Endpoint[]>`select id, business_id, kind, last_received_at from webhook_endpoints where org_id = ${ctx.orgId}`)], s: await services(tx, ctx),
    stripe: [...(await tx<StripeAccount[]>`select id, business_id, live, app.stripe_ready(id) as ready, last_event_at, last_error from stripe_accounts where org_id = ${ctx.orgId}`)] }));
  return <Integrations mailboxes={d.mailboxes} endpoints={d.endpoints} google={googleConfigured()} dev={process.env.APP_ENV === "development"} notice={p.connected ? "Google is connected. The first sync runs within two minutes." : NOTICE[p.error ?? ""]}>{ctx.permissions.includes("marketing.read") && <WordPress />}<StripePanel accounts={d.stripe} /><ServiceKeys saved={d.s.saved} ai={{ ...d.s.settings, models: AI_MODELS }} /></Integrations>;
}
