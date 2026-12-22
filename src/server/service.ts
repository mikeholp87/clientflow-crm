import "server-only";
import { z } from "zod";
import type { TICKET_PRIORITY, TICKET_STATUS } from "@/lib/forms";
import { asPublic } from "./sales/stripe";
import type { AsUser } from "./action";
import type { Scope } from "./crm/contacts";
import type { Tx } from "./db";
import { UserError } from "./errors";
import { isUuid, type Brand } from "./marketing";
import { ask, type AiCall } from "./revenue/ai";

export type TicketStatus = keyof typeof TICKET_STATUS;
export type TicketRow = { id: string; number: number; business_id: string; subject: string; status: TicketStatus; priority: keyof typeof TICKET_PRIORITY; source: string; contact_id: string | null; contact: string | null; company_id: string | null; company: string | null; product_id: string | null; product: string | null; assignee_id: string | null; assignee: string | null;
  thread_id: string | null; mailbox_id: string | null; email: string | null; created_at: Date; first_response_at: Date | null; resolved_at: Date | null; last_message_at: Date; response_seconds: number | null; resolve_seconds: number | null };
export const TICKET_VIEWS = { open: "Open", mine: "Assigned to me", unassigned: "Unassigned", awaiting: "Awaiting customer", done: "Resolved and closed", all: "All" } as const;
export const listTickets = async (tx: Tx, ctx: Scope, f: { view?: string; q?: string; id?: string; contact?: string } = {}): Promise<TicketRow[]> => {
  const live = tx`t.status in ('new','open','in_progress')`;
  return [...(await tx<TicketRow[]>`select t.id, t.number, t.business_id, t.subject, t.status, t.priority, t.source, t.contact_id, coalesce(nullif(c.full_name,''), c.primary_email::text) as contact, t.company_id, co.name as company, t.product_id, p.name as product, t.assignee_id, coalesce(nullif(a.full_name,''), a.email::text) as assignee,
      t.thread_id, e.mailbox_id, c.primary_email::text as email, t.created_at, t.first_response_at, t.resolved_at, t.last_message_at, extract(epoch from t.first_response_at - t.created_at)::int as response_seconds, extract(epoch from t.resolved_at - t.created_at)::int as resolve_seconds
    from customer_tickets t left join contacts c on c.id = t.contact_id left join companies co on co.id = t.company_id left join products p on p.id = t.product_id left join profiles a on a.id = t.assignee_id left join email_threads e on e.id = t.thread_id
    where t.org_id = ${ctx.orgId} ${f.id ? tx`and t.id = ${f.id}` : f.contact ? tx`and t.contact_id = ${f.contact}` : tx`${ctx.businessId ? tx`and t.business_id = ${ctx.businessId}` : tx``}
      ${f.view === "all" ? tx`` : f.view === "done" ? tx`and t.status in ('resolved','closed')` : f.view === "awaiting" ? tx`and t.status = 'awaiting'` : f.view === "mine" ? tx`and ${live} and t.assignee_id = ${ctx.userId}` : f.view === "unassigned" ? tx`and ${live} and t.assignee_id is null` : tx`and ${live}`}
      ${f.q ? tx`and (t.subject ilike ${`%${f.q.replace(/[\\%_]/g, "\\$&")}%`} or t.number::text = ${f.q.replace(/^#/, "")} or c.id in (select app.search_contacts(${ctx.orgId}, ${f.q.slice(0, 100)})))` : tx``}`}
    order by ${f.view === "done" || f.view === "all" ? tx`t.last_message_at desc` : tx`array_position(array['urgent','high','medium','low'], t.priority), t.last_message_at`} limit 200`)];
};
export type TicketMessage = { id: string; kind: "note" | "reply" | "customer"; body: string; author: string | null; emailed: boolean; created_at: Date; files: { id: string; name: string; size: number }[] };
export const ticketMessages = async (tx: Tx, id: string): Promise<TicketMessage[]> => [...(await tx<TicketMessage[]>`select m.id, m.kind, m.body, m.email_message_id is not null as emailed, m.created_at, coalesce(nullif(p.full_name,''), p.email::text) as author,
    coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'size', f.size)) from files f where f.message_id = m.id), '[]') as files from ticket_messages m left join profiles p on p.id = m.author_id where m.ticket_id = ${id} order by m.created_at`)];
/** Approved emails for this ticket that have not been delivered. They are not part of the conversation until they are sent. */
export const pendingEmails = async (tx: Tx, thread: string | null): Promise<{ id: string; status: string; error: string | null; body: string }[]> => (thread ? [...(await tx<{ id: string; status: string; error: string | null; body: string }[]>`select id, status, error, body from email_messages where thread_id = ${thread} and direction = 'out' and status in ('draft','queued','sending','failed') order by created_at`)] : []);
export type TicketStats = { open: number; unanswered: number; response: number | null; answered: number; resolution: number | null; resolved: number };
export const ticketStats = async (tx: Tx, ctx: Scope): Promise<TicketStats> => (await tx<TicketStats[]>`select count(*) filter (where status in ('new','open','in_progress'))::int as open, count(*) filter (where first_response_at is null and status not in ('resolved','closed'))::int as unanswered,
    percentile_cont(0.5) within group (order by extract(epoch from first_response_at - created_at)) filter (where first_response_at > now() - interval '30 days')::int as response, count(*) filter (where first_response_at > now() - interval '30 days')::int as answered,
    percentile_cont(0.5) within group (order by extract(epoch from resolved_at - created_at)) filter (where resolved_at > now() - interval '30 days')::int as resolution, count(*) filter (where resolved_at > now() - interval '30 days')::int as resolved
  from customer_tickets t where org_id = ${ctx.orgId} ${ctx.businessId ? tx`and business_id = ${ctx.businessId}` : tx``}`)[0];

// ---------------------------------------------------------------- knowledge base
export type Article = { id: string; business_id: string; product_id: string | null; product: string | null; title: string; category: string; body: string; visibility: "internal" | "public"; status: "draft" | "published" | "archived"; updated_at: Date };
export const listArticles = async (tx: Tx, ctx: Scope, f: { q?: string; id?: string; product?: string; status?: string; business?: string; any?: boolean; limit?: number } = {}): Promise<Article[]> => {
  // "any" matches articles that share some of the words, best first. A customer's question rarely contains all the words of the answer.
  const query = f.q ? (f.any ? tx`replace(plainto_tsquery('english', ${f.q})::text, '&', '|')::tsquery` : tx`websearch_to_tsquery('english', ${f.q})`) : null, business = f.business ?? ctx.businessId;
  return [...(await tx<Article[]>`select k.id, k.business_id, k.product_id, p.name as product, k.title, k.category, k.body, k.visibility, k.status, k.updated_at from knowledge_articles k left join products p on p.id = k.product_id
    where k.org_id = ${ctx.orgId} ${f.id ? tx`and k.id = ${f.id}` : tx`${business ? tx`and k.business_id = ${business}` : tx``} ${f.status ? tx`and k.status = ${f.status}` : tx`and k.status <> 'archived'`} ${f.product ? tx`and k.product_id = ${f.product}` : tx``}`} ${query ? tx`and k.search @@ ${query}` : tx``}
    order by ${query ? tx`ts_rank(k.search, ${query}) desc` : tx`lower(k.category), lower(k.title)`} limit ${f.limit ?? 200}`)];
};
export type PublicArticles = { brand: Brand; articles: { id: string; title: string; category: string; excerpt: string }[] };
export type PublicArticle = { id: string; title: string; category: string; body: string; updated_at: string; product: string | null; brand: Brand };
export const publicArticles = async (business: string, q: string): Promise<PublicArticles | null> => (isUuid(business) ? asPublic(async (tx) => (await tx`select app.public_articles(${business}, ${q.trim().slice(0, 200)}) as r`)[0].r) : null);
export const publicArticle = async (id: string): Promise<PublicArticle | null> => (isUuid(id) ? asPublic(async (tx) => (await tx`select app.public_article(${id}) as r`)[0].r) : null);

const draft = z.object({ reply: z.string(), used_articles: z.array(z.string()), unsure_about: z.string() });
/** Returns text for the reply box. Nothing is saved or sent. */
export async function draftTicketReply(asUser: AsUser, ctx: Scope, id: string, call?: AiCall): Promise<{ reply: string; articles: { id: string; title: string }[]; unsure: string }> {
  const d = await asUser(async (tx) => {
    const [t] = await listTickets(tx, ctx, { id });
    if (!t) throw new UserError("Ticket not found.");
    const messages = (await ticketMessages(tx, id)).slice(-20), last = messages.filter((m) => m.kind === "customer").at(-1);
    const q = `${t.subject} ${last?.body ?? ""}`.slice(0, 1000);
    return { t, messages, articles: await listArticles(tx, ctx, { q, any: true, status: "published", business: t.business_id, limit: 4 }) };
  });
  const r = await ask(asUser, { org: ctx.orgId, business: d.t.business_id, feature: "ticket.reply", schema: draft,
    data: { subject: d.t.subject, customer: d.t.contact, product: d.t.product, conversation: d.messages.map((m) => ({ from: m.kind === "customer" ? "customer" : m.kind === "note" ? "internal note" : "our team", text: m.body.slice(0, 6000) })), articles: d.articles.map((a) => ({ id: a.id, title: a.title, visibility: a.visibility, text: a.body.slice(0, 6000) })) },
    task: "Write our team's next reply to the customer in this support ticket. Plain text, short, no subject line, no placeholders. Use only facts from the conversation and the articles. Never reveal internal notes or that they exist, and do not quote internal articles as something the customer can open. Do not promise refunds, dates or fixes that our team has not already stated. In used_articles list the ids of the articles you relied on. In unsure_about say in one sentence what a person must check before sending, or leave it empty." }, call);
  return { reply: r.reply, unsure: r.unsure_about, articles: d.articles.filter((a) => r.used_articles.includes(a.id)).map((a) => ({ id: a.id, title: a.title })) };
}

// ---------------------------------------------------------------- customer portal
export type Portal = { id: string; brand: Brand; knowledge: boolean };
export type Overview = {
  tickets: { id: string; number: number; subject: string; status: TicketStatus; at: string }[]; documents: { token: string; kind: "proposal" | "quote" | "contract"; title: string; status: string; at: string; total_minor: number; currency: string }[];
  invoices: { token: string; number: string; issued_on: string; due_on: string; total_minor: number; paid_minor: number; currency: string }[]; files: { id: string; name: string; size: number; at: string }[];
  projects: { id: string; title: string; status: string | null; updates: { body: string; at: string }[] }[]; meetings: { id: string; title: string; starts_at: string; ends_at: string; location: string | null; status: string }[];
};
export type PortalTicket = { id: string; number: number; subject: string; status: TicketStatus; created_at: string; messages: { id: string; mine: boolean; body: string; at: string; author: string | null; files: { id: string; name: string; size: number }[] }[] };
export const myPortals = async (tx: Tx): Promise<Portal[]> => (await tx`select app.my_portals() as r`)[0].r;
export const portalOverview = async (tx: Tx, access: string): Promise<Overview | null> => (isUuid(access) ? (await tx`select app.portal_overview(${access}) as r`)[0].r : null);
export const portalTicket = async (tx: Tx, access: string, ticket: string): Promise<PortalTicket | null> => (isUuid(access) && isUuid(ticket) ? ((await tx`select app.portal_ticket(${access}, ${ticket}) as r`)[0]?.r ?? null) : null);
export type AccessRow = { id: string; business_id: string; contact_id: string; contact: string; email: string; whole_company: boolean; accepted_at: Date | null; expired: boolean; last_seen_at: Date | null };
export const listAccess = async (tx: Tx, ctx: Scope, contact?: string): Promise<AccessRow[]> => [...(await tx<AccessRow[]>`select a.id, a.business_id, a.contact_id, coalesce(nullif(c.full_name,''), c.primary_email::text) as contact, a.email::text, a.company_id is not null as whole_company, a.accepted_at, a.accepted_at is null and a.expires_at < now() as expired, a.last_seen_at
  from portal_access a join contacts c on c.id = a.contact_id where a.org_id = ${ctx.orgId} and a.revoked_at is null ${contact ? tx`and a.contact_id = ${contact}` : ctx.businessId ? tx`and a.business_id = ${ctx.businessId}` : tx``} order by a.created_at desc limit 200`)];
export type SharedFile = { id: string; name: string; size: number; shared: boolean; business_id: string; created_at: Date };
export const listFiles = async (tx: Tx, by: { contact_id?: string; company_id?: string }): Promise<SharedFile[]> => [...(await tx<SharedFile[]>`select id, name, size, shared, business_id, created_at from files where ${by.contact_id ? tx`contact_id = ${by.contact_id}` : tx`company_id = ${by.company_id!}`} order by created_at desc limit 200`)];

/** Files come from strangers, so the browser is told to save them and never to open or run them. */
export const download = (name: string, content: Uint8Array) => new Response(new Uint8Array(content), { headers: { "content-type": "application/octet-stream", "content-disposition": `attachment; filename="${name.replace(/[^\w. -]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`, "content-security-policy": "default-src 'none'; sandbox", "x-content-type-options": "nosniff", "cache-control": "private, no-store" } });
export const MAX_FILE = 4 * 1024 * 1024;
export async function readUpload(req: Request): Promise<{ form: FormData; name: string; bytes: Buffer } | Response> {
  // The session cookie is SameSite=Lax already; this also refuses other sites' forms outright.
  if (!["same-origin", null].includes(req.headers.get("sec-fetch-site"))) return Response.json({ error: "Not allowed" }, { status: 403 });
  if (Number(req.headers.get("content-length") ?? Infinity) > MAX_FILE + 100_000) return Response.json({ error: "Files can be up to 4 MB." }, { status: 413 });
  const form = await req.formData().catch(() => null), f = form?.get("file");
  if (!form || !(f instanceof File) || !f.size) return Response.json({ error: "Choose a file." }, { status: 400 });
  if (f.size > MAX_FILE) return Response.json({ error: "Files can be up to 4 MB." }, { status: 413 });
  return { form, name: f.name.replace(/[\x00-\x1f/\\]/g, "_").slice(-200) || "file", bytes: Buffer.from(await f.arrayBuffer()) };
}
export const productOptions = async (tx: Tx, ctx: Scope) => [...(await tx<{ id: string; name: string; business_id: string }[]>`select id, name, business_id from products where org_id = ${ctx.orgId} and archived_at is null order by lower(name)`)];
