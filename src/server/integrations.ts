import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { AsUser } from "./action";
import type { Context } from "./context";
import { open } from "./crypto";
import type { Tx } from "./db";
import { UserError } from "./errors";
import { aiError } from "./revenue/ai";
import { dataforseoAccount, secretFor } from "./revenue/services";
import { stripeClient } from "./sales/stripe";

export type Connection = { key: string; name: string; group: "ready" | "bridge" | "missing"; status: "connected" | "waiting" | "problem" | "off" | "bridge" | "missing"; about: string; needs: string; account: string | null; access: string; lastOk: Date | null; error: string | null; sync: string; manual: { mailbox: string }[]; test: { provider: "anthropic" | "dataforseo" | "stripe"; account?: string; label: string }[]; href: string };
type Tests = { anthropic: (key: string) => Promise<unknown>; dataforseo: (credentials: string) => Promise<unknown>; stripe: (key: string) => Promise<unknown> };
/** One request per service that only reads and costs nothing. VisiScan has none, so it is proven by running a scan. */
const LIVE: Tests = { anthropic: (apiKey) => new Anthropic({ apiKey, timeout: 20_000, maxRetries: 0 }).models.list({ limit: 1 }), dataforseo: dataforseoAccount, stripe: (key) => stripeClient(key).checkout.sessions.list({ limit: 1 }) };
export async function testConnection(asUser: AsUser, org: string, i: { provider: keyof Tests; account?: string }, tests: Tests = LIVE) {
  let key: string;
  if (i.provider === "stripe") {
    const [s] = i.account ? await asUser((tx) => tx`select * from app.stripe_key(${i.account!})`) : [];
    if (!s) throw new UserError("Stripe is not connected for this business."); key = open(s.cipher, s.account_id);
  } else key = await secretFor(asUser, org, i.provider);
  let problem: string | null = null;
  try { await tests[i.provider](key); }
  catch (e) { problem = i.provider === "anthropic" ? aiError(e).message : i.provider === "stripe" ? stripeProblem(e) : e instanceof Error ? e.message : "The test failed."; }
  if (i.provider !== "stripe") await asUser((tx) => tx`select app.note_integration(${org}, ${i.provider}, ${problem})`);
  if (problem) throw new UserError(problem);
}
const stripeProblem = (e: unknown) => { const t = (e as { type?: string }).type; return t === "StripeAuthenticationError" ? "Stripe rejected the saved key." : t === "StripePermissionError" ? "The Stripe key works but may not read Checkout Sessions. Add that permission to the key." : "Stripe did not answer as expected. Try again."; };

const date = (l: (Date | string | null | undefined)[]) => { const d = l.filter(Boolean).map((x) => new Date(x as string).getTime()); return d.length ? new Date(Math.max(...d)) : null; };
/** Every service the plan names, with its true state. Connected means it has answered or sent something, never just that a key was saved. */
export async function listConnections(tx: Tx, ctx: Context, googleReady: boolean): Promise<Connection[]> {
  const o = ctx.orgId, [boxes, hooks, keys, stripe, targets, [use]] = [
    await tx`select id, address::text, status, case when synced_until > created_at then synced_until end as synced_until, last_error from mailboxes where org_id = ${o} and provider = 'gmail' and status <> 'disconnected' order by address`,
    await tx`select w.last_received_at, b.name from webhook_endpoints w join businesses b on b.id = w.business_id where w.org_id = ${o}`, await tx`select provider, verified_at, last_error from integrations where org_id = ${o}`,
    await tx`select a.id, a.live, a.last_event_at, a.last_error, app.stripe_ready(a.id) as ready, b.name from stripe_accounts a join businesses b on b.id = a.business_id where a.org_id = ${o} order by b.name`,
    await tx`select kind, name, last_ok_at, last_error from webhook_targets where org_id = ${o}`,
    await tx`select (select max(completed_at) from assessments where org_id = ${o} and kind = 'visiscan' and status = 'completed') as visi, (select max(created_at) from ai_usage where org_id = ${o} and outcome = 'ok') as ai, (select max(created_at) from form_submissions where org_id = ${o}) as forms, (select count(*)::int from forms where org_id = ${o} and status = 'active') as active_forms`];
  const row = (key: string, name: string, x: Partial<Connection>): Connection => ({ key, name, group: "ready", status: "off", about: "", needs: "", account: null, access: "", lastOk: null, error: null, sync: "", manual: [], test: [], href: "", ...x });
  type Rows = readonly Record<string, unknown>[];
  const saved = (p: string) => keys.find((k) => k.provider === p), err = (l: Rows) => (l.find((x) => x.last_error)?.last_error as string | undefined) ?? null, names = (l: Rows) => l.map((x) => x.address ?? x.name).join(", ") || null;
  const state = (on: boolean, ok: Date | null, error: string | null): Connection["status"] => (!on ? "off" : error ? "problem" : ok ? "connected" : "waiting");
  const google = (key: string, name: string, access: string): Connection => { const ok = date(boxes.map((b) => b.synced_until)), e = err(boxes) ?? (boxes.some((b) => b.status === "needs_reconnect") ? "Reconnect needed" : null); return row(key, name, { status: state(boxes.length > 0, ok, e), account: names(boxes), access, lastOk: ok, error: e, sync: "Every 2 minutes", manual: boxes.filter((b) => b.status === "connected").map((b) => ({ mailbox: b.id as string })), href: "#mailboxes",
    about: key === "gmail" ? "Sends approved email and brings in mail from your contacts." : "Shows your meetings next to CRM work.", needs: googleReady ? "Google verifies apps that read Gmail before people outside your organization can connect." : "This server needs a Google client ID and secret first." }); };
  const cal = date(hooks.map((h) => h.last_received_at)), sOk = date(stripe.map((s) => s.last_event_at)), sErr = err(stripe), n8n = targets.filter((x) => x.kind === "n8n"), other = targets.filter((x) => x.kind !== "n8n"), nOk = date(n8n.map((x) => x.last_ok_at)), wOk = date(other.map((x) => x.last_ok_at)), v = saved("visiscan"), d = saved("dataforseo"), a = saved("anthropic");
  const missing = (key: string, name: string, about: string, needs: string) => row(key, name, { group: "missing", status: "missing", about, needs });
  const bridge = (key: string, name: string, about: string, needs: string, href: string) => row(key, name, { group: "bridge", status: "bridge", about, needs, href });
  return [
    google("gmail", "Gmail", "Read mail, send approved mail"), google("calendar", "Google Calendar", "Read events only"),
    row("calcom", "Cal.com", { status: state(hooks.length > 0, cal, null), about: "Turns bookings into meetings and contacts.", needs: "Works on every Cal.com plan that has webhooks.", account: names(hooks), access: "Receives bookings only", lastOk: cal, sync: "At once, when Cal.com sends it", href: "#calcom" }),
    row("stripe", "Stripe", { status: state(stripe.length > 0, sOk, sErr ?? (stripe.some((s) => !s.ready) ? "Webhook secret missing" : null)), about: "Online invoice payment, refunds and subscriptions.", needs: "Stripe charges a fee for each payment.", account: stripe.map((s) => `${s.name}${s.live ? "" : " (test)"}`).join(", ") || null, access: "What the restricted key allows", lastOk: sOk, error: sErr, sync: "At once, when Stripe sends it", test: stripe.map((s) => ({ provider: "stripe" as const, account: s.id as string, label: s.name as string })), href: "#stripe" }),
    row("wordpress", "WordPress and website forms", { status: ctx.isDemo ? "off" : use.forms ? "connected" : use.active_forms ? "waiting" : "off", about: "A plugin or embed code that puts your forms on a site. Connected means an answer has arrived.", needs: "Self-hosted WordPress, or a WordPress.com plan that allows plugins.", access: "Receives form answers only", lastOk: ctx.isDemo ? null : date([use.forms]), sync: "At once, when a form is sent", href: "#wordpress" }),
    row("n8n", "n8n", { status: state(n8n.length > 0, nOk, err(n8n)), about: "Workflows can call your n8n flows, and n8n can call the API.", needs: "Free when you host n8n yourself.", account: names(n8n), access: "Receives what a workflow step sends", lastOk: nOk, error: err(n8n), sync: "When a workflow or event runs", href: "/webhooks" }),
    row("visiscan", "VisiScan", { status: state(!!v, date([use.visi]), v?.last_error), about: "AI visibility scans for prospects and clients.", needs: "A VisiScan API key. Each scan uses your VisiScan allowance, so there is no free test.", account: v ? "API key saved" : null, access: "Starts and reads scans", lastOk: date([use.visi]), error: v?.last_error ?? null, sync: "When you run a check", href: "#services" }),
    row("dataforseo", "DataForSEO", { status: state(!!d, date([d?.verified_at]), d?.last_error), about: "Finds businesses for lead discovery.", needs: "Paid per request.", account: d ? "API login saved" : null, access: "Reads business listings", lastOk: date([d?.verified_at]), error: d?.last_error ?? null, sync: "When you run research", test: d ? [{ provider: "dataforseo", label: "DataForSEO" }] : [], href: "#services" }),
    row("anthropic", "Claude", { status: state(!!a, date([use.ai, a?.verified_at]), a?.last_error), about: "AI drafts, the assistant and AI workflow steps.", needs: "An Anthropic API account, paid per use.", account: a ? "API key saved" : null, access: "Receives the records a request is about", lastOk: date([use.ai, a?.verified_at]), error: a?.last_error ?? null, sync: "When someone uses AI", test: a ? [{ provider: "anthropic", label: "Claude" }] : [], href: "#services" }),
    row("webhooks", "Webhooks", { status: state(other.length > 0, wOk, err(other)), about: "Signed calls to any address you approve.", needs: "No cost.", account: names(other), access: "Receives record ids, or what a workflow step sends", lastOk: wOk, error: err(other), sync: "When an event happens", href: "/webhooks" }),
    bridge("make", "Make", "Use a custom webhook in Make for events, and its HTTP module with an API key for changes.", "A Make plan with enough operations.", "/webhooks"), bridge("zapier", "Zapier", "Use Webhooks by Zapier for events and API calls.", "Webhooks by Zapier needs a paid Zapier plan.", "/webhooks"),
    bridge("hubspot", "HubSpot", "Export contacts from HubSpot as CSV and import the file.", "Any plan that can export.", "/contacts/import"), bridge("highlevel", "HighLevel", "Export contacts from HighLevel as CSV and import the file.", "Any plan that can export.", "/contacts/import"),
    missing("tubeanalytics", "TubeAnalytics", "Channel statistics for sponsorship media kits.", "It has no published API to connect to yet."), missing("apollo", "Apollo", "Contact data for research.", "Needs an Apollo plan with API access."), missing("apify", "Apify", "Website and listing collection.", "Paid per run."), missing("treg", "Treg", "Data tools for research.", "Paid per call."),
    missing("analytics", "Google Analytics", "Website visits per campaign.", "Needs Google app verification."), missing("searchconsole", "Search Console", "Search performance of client sites.", "Needs Google app verification."), missing("youtube", "YouTube", "Channel and video statistics.", "Needs a Google API key with quota."),
    missing("slack", "Slack", "Notifications in a channel. A workflow can call an address that forwards to Slack.", "Needs a Slack app."), missing("telegram", "Telegram", "Messages in the inbox.", "Needs a Telegram bot."), missing("whatsapp", "WhatsApp Business", "Messages in the inbox.", "Needs a verified Meta business account, paid per conversation."),
  ];
}
