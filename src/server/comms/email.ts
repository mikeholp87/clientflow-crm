import "server-only";
import type { Tx } from "../db";
import { UserError } from "../errors";
import type { Scope } from "../crm/contacts";
import { open } from "../crypto";
import { money } from "@/lib/format";
import { bouncedAddress, gmailProvider, localProvider, ReconnectError, SendError, type Provider } from "./providers";

type AsUser = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
export type Mailbox = { id: string; org_id: string; business_id: string; user_id: string; provider: "local" | "gmail"; address: string; status: string; synced_until: Date; last_error: string | null; daily_limit: number; create_tickets: boolean };
export type ThreadRow = { id: string; subject: string; status: string; contact_id: string; contact_name: string; business_id: string; mailbox_id: string; last_message_at: Date | null; last_direction: "in" | "out" | null; drafts: number; waiting: number };
export type Message = { id: string; direction: "in" | "out"; status: string; from_address: string; to_address: string; subject: string; body: string; send_after: Date | null; cancel_on_reply: boolean; sent_at: Date | null; error: string | null; created_at: Date };
export type Template = { id: string; category: string; name: string; subject: string; body: string; business_id: string | null };

export function fill(text: string, v: Record<string, string | null | undefined>): string {
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (whole, k: string) => v[k] || whole); // unknown or empty values stay visible, and approval refuses them
}
export async function listThreads(tx: Tx, ctx: Scope, p: { view?: string; id?: string } = {}): Promise<ThreadRow[]> {
  return tx<ThreadRow[]>`select t.id, t.subject, t.status, t.contact_id, coalesce(nullif(c.full_name,''), c.primary_email::text) as contact_name, t.business_id, t.mailbox_id, t.last_message_at, t.last_direction, m.drafts, m.waiting
    from email_threads t join contacts c on c.id = t.contact_id, lateral (select count(*) filter (where status in ('draft','failed'))::int as drafts, count(*) filter (where status = 'queued')::int as waiting from email_messages x where x.thread_id = t.id) m
    where t.org_id = ${ctx.orgId} ${ctx.businessId ? tx`and t.business_id = ${ctx.businessId}` : tx``} ${p.id ? tx`and t.id = ${/^[0-9a-f-]{36}$/i.test(p.id) ? p.id : null}` : tx``}
      ${p.view === "drafts" ? tx`and m.drafts > 0` : p.view === "scheduled" ? tx`and m.waiting > 0` : p.view === "closed" ? tx`and t.status = 'closed'` : p.view === "all" ? tx`` : tx`and t.status = 'open' and t.last_direction = 'in'`}
    order by coalesce(t.last_message_at, t.created_at) desc limit 100`;
}
export async function mailboxesAndTemplates(tx: Tx, ctx: Scope) {
  return {
    mailboxes: [...(await tx<Pick<Mailbox, "id" | "address" | "business_id">[]>`select id, address::text, business_id from mailboxes where org_id = ${ctx.orgId} and status = 'connected' order by (business_id = ${ctx.businessId}) desc nulls last, address`)],
    templates: [...(await tx<Template[]>`select id, category, name, subject, body, business_id from email_templates where org_id = ${ctx.orgId} and archived_at is null order by name`)],
  };
}
export async function threadMessages(tx: Tx, id: string): Promise<Message[]> {
  return tx<Message[]>`select id, direction, status, from_address::text, to_address::text, subject, body, send_after, cancel_on_reply, sent_at, error, created_at from email_messages where thread_id = ${id} order by coalesce(sent_at, created_at)`;
}
export async function createDraft(tx: Tx, ctx: Scope, i: { contact_id: string; mailbox_id: string; thread_id?: string | null; to_address?: string | null; subject: string; body: string; send_after: Date | null; cancel_on_reply: boolean }) {
  const [box] = await tx<Mailbox[]>`select * from mailboxes where id = ${i.mailbox_id} and org_id = ${ctx.orgId} and status = 'connected'`;
  if (!box) throw new UserError("Choose a connected mailbox.");
  const [c] = await tx`select c.first_name, c.last_name, c.primary_email::text as email, co.name as company, coalesce(co.website, 'https://' || co.domain) as website, co.industry, b.name as business, b.email_signature, b.booking_url, (select full_name from profiles where id = ${ctx.userId}) as sender,
      d.title as deal, d.value_minor as deal_value, d.currency as deal_currency, (select array(select f->>'label' from jsonb_array_elements(a.findings) f where f->>'state' = 'not_seen' limit 5) from assessments a where a.company_id = c.company_id and a.status = 'completed' order by a.created_at desc limit 1) as gaps
    from contacts c left join companies co on co.id = c.company_id join businesses b on b.id = ${box.business_id}
      left join lateral (select title, value_minor, currency from deals x where x.primary_contact_id = c.id and x.business_id = b.id and x.status = 'open' and x.archived_at is null order by x.created_at desc limit 1) d on true where c.id = ${i.contact_id} and c.org_id = ${ctx.orgId}`;
  if (!c) throw new UserError("Contact not found.");
  const to = i.to_address || c.email;
  if (!to) throw new UserError("This contact has no email address.");
  const v = { first_name: c.first_name, last_name: c.last_name, company: c.company, company_name: c.company, website: c.website, industry: c.industry, business: c.business, business_name: c.business, signature: c.email_signature || c.sender, booking_link: c.booking_url, sender_name: c.sender,
    service: c.deal, deal_value: c.deal_value > 0 ? money(c.deal_value, c.deal_currency) : null, audit_summary: c.gaps?.length ? c.gaps.map((g: string) => `- ${g}`).join("\n") : null };
  let thread = i.thread_id;
  if (thread) { if (!(await tx`select 1 from email_threads where id = ${thread} and contact_id = ${i.contact_id} and mailbox_id = ${box.id}`).length) throw new UserError("That conversation belongs to another contact or mailbox."); }
  else thread = (await tx`insert into email_threads (org_id, business_id, mailbox_id, contact_id, subject) values (${ctx.orgId}, ${box.business_id}, ${box.id}, ${i.contact_id}, ${fill(i.subject, v)}) returning id`)[0].id as string;
  const [{ id }] = await tx`insert into email_messages (org_id, thread_id, direction, status, from_address, to_address, subject, body, send_after, cancel_on_reply)
    values (${ctx.orgId}, ${thread!}, 'out', 'draft', ${box.address}, ${to}, ${fill(i.subject, v)}, ${fill(i.body, v)}, ${i.send_after}, ${i.cancel_on_reply}) returning id`;
  return { id: id as string, thread_id: thread! };
}

export async function providerFor(tx: Tx, box: Mailbox): Promise<Provider> {
  if (box.provider === "local") return localProvider(box.address);
  const [{ c }] = await tx`select app.mailbox_secret(${box.id}) as c`;
  if (!c) throw new ReconnectError("This mailbox has no saved access. Reconnect it.");
  return gmailProvider(open(c, box.id));
}
/** At most once: "sending" is committed before the provider is called, so a crash can lose certainty but never send twice. */
export async function sendEmail(asUser: AsUser, id: string, make: (tx: Tx, box: Mailbox) => Promise<Provider> = providerFor): Promise<void> {
  const claimed = await asUser(async (tx) => {
    const [m] = await tx<(Message & { thread_id: string })[]>`select * from app.claim_email(${id})`;
    if (!m) return null;
    const [t] = await tx`select t.external_id, (select message_id from email_messages where thread_id = t.id and message_id is not null order by sent_at desc limit 1) as reply_to, to_jsonb(b) as box from email_threads t join mailboxes b on b.id = t.mailbox_id where t.id = ${m.thread_id}`;
    return { m, t };
  });
  if (!claimed) {
    // Still "sending" when claimed again means an earlier attempt died in the middle. Do not guess.
    await asUser((tx) => tx`select app.finish_email(${id}, null, null, null, 'Delivery is unknown because sending was interrupted. Check the mailbox before trying again.', false)`);
    return;
  }
  const { m, t } = claimed, finish = (a: string | null, b: string | null, c: string | null, error: string | null, retry = false) => asUser((tx) => tx`select app.finish_email(${id}, ${a}, ${b}, ${c}, ${error}, ${retry})`);
  let sent;
  try {
    const provider = await asUser((tx) => make(tx, t.box as Mailbox));
    sent = await provider.send({ id, from: m.from_address, to: m.to_address, subject: m.subject, body: m.body, threadId: t.external_id, inReplyTo: t.reply_to });
  } catch (e) {
    const known = e instanceof SendError ? e.definite : e instanceof ReconnectError, retry = e instanceof SendError && e.retry;
    if (e instanceof ReconnectError) await asUser((tx) => tx`update mailboxes set status = 'needs_reconnect', last_error = ${e.message} where id = ${(t.box as Mailbox).id}`);
    await finish(null, null, null, known ? (e as Error).message : "Delivery is unknown because the mail service did not answer. Check the mailbox before trying again.", retry);
    if (retry) throw e; // the queue backs off and tries again
    return;
  }
  await finish(sent.externalId, sent.threadId, sent.messageId, null);
}
export async function syncMailbox(asUser: AsUser, id: string, make: (tx: Tx, box: Mailbox) => Promise<Provider> = providerFor): Promise<number> {
  const [box] = await asUser((tx) => tx<Mailbox[]>`select * from mailboxes where id = ${id} and status = 'connected'`);
  if (!box) return 0;
  const started = new Date();
  try {
    const provider = await asUser((tx) => make(tx, box));
    // Overlap by ten minutes; duplicates are ignored by their provider id.
    const list = await provider.fetchSince(new Date(new Date(box.synced_until).getTime() - 600_000));
    const events = provider.events ? await provider.events(new Date(Date.now() - 7 * 864e5), new Date(Date.now() + 60 * 864e5)) : [];
    return await asUser(async (tx) => {
      let n = 0;
      for (const m of list) { const gone = bouncedAddress(m); if (gone) await tx`select app.record_bounce(${id}, ${gone})`; }
      for (const m of list.sort((a, b) => a.at.getTime() - b.at.getTime())) if ((await tx`select app.receive_email(${id}, ${m.externalId}, ${m.threadId}, ${m.from}, ${m.subject}, ${m.body}, ${m.at}, ${m.messageId}) as r`)[0].r) n++;
      for (const e of events) {
        const [c] = e.attendees.length ? await tx`select contact_id from contact_emails where org_id = ${box.org_id} and email = any(${e.attendees}::citext[]) limit 1` : [];
        if (c) await tx`insert into meetings (org_id, business_id, contact_id, title, starts_at, ends_at, location, status, source, external_id) values (${box.org_id}, ${box.business_id}, ${c.contact_id}, ${e.title.slice(0, 300)}, ${e.start}, ${e.end}, ${e.location}, ${e.canceled ? "canceled" : "scheduled"}, 'google', ${e.id})
          on conflict (org_id, source, external_id) do update set title = excluded.title, starts_at = excluded.starts_at, ends_at = excluded.ends_at, location = excluded.location, status = case when excluded.status = 'canceled' then 'canceled' else meetings.status end`;
      }
      await tx`update mailboxes set synced_until = ${started}, last_error = null where id = ${id}`;
      return n;
    });
  } catch (e) {
    const gone = e instanceof ReconnectError;
    await asUser((tx) => tx`update mailboxes set status = ${gone ? "needs_reconnect" : "connected"}, last_error = ${e instanceof Error ? e.message.slice(0, 300) : "Sync failed"} where id = ${id}`);
    if (gone) return 0;
    throw e;
  }
}
