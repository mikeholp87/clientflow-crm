import "server-only";

export type Outgoing = { id: string; from: string; to: string; subject: string; body: string; threadId: string | null; inReplyTo: string | null };
export type Incoming = { externalId: string; threadId: string; from: string; subject: string; body: string; at: Date; messageId: string | null };
export type Sent = { externalId: string; threadId: string; messageId: string | null };
export type CalendarEvent = { id: string; title: string; start: Date; end: Date; location: string | null; attendees: string[]; canceled: boolean };
export type Provider = { send(m: Outgoing): Promise<Sent>; fetchSince(since: Date): Promise<Incoming[]>; events?(from: Date, to: Date): Promise<CalendarEvent[]> };
/** `definite` means the provider rejected the message, so it certainly was not delivered. */
/** The address in a permanent delivery failure notice, or null. Temporary (4.x.x) failures do not count. */
export function bouncedAddress(m: Pick<Incoming, "from" | "body">): string | null {
  if (!/^(mailer-daemon|postmaster)@/i.test(m.from) || !/\b5\.\d{1,3}\.\d{1,3}\b|\b55[0-4]\b/.test(m.body)) return null;
  return /(?:final-recipient:\s*rfc822;\s*|(?:delivered|delivery) to\s+)<?([^\s<>;,]+@[^\s<>;,]+\.[a-z]{2,})/i.exec(m.body)?.[1].toLowerCase() ?? null;
}
export class SendError extends Error {
  constructor(message: string, readonly definite: boolean, readonly retry = false) { super(message); }
}
export class ReconnectError extends Error {}

const address = (v: string) => (/<([^<>\s]+@[^<>\s]+)>/.exec(v)?.[1] ?? v).trim().toLowerCase();

/** Development only: delivers to, and reads replies from, the local mail catcher. Nothing leaves this computer. */
export function localProvider(mailbox: string): Provider {
  if (process.env.APP_ENV !== "development") throw new Error("The local test mailbox only works in development");
  const api = `http://127.0.0.1:${process.env.DEV_MAIL_UI_PORT ?? 54333}/api/v1`;
  return {
    async send(m) {
      const messageId = `${m.id}@crm.local`;
      const res = await fetch(`${api}/send`, { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ From: { Email: m.from }, To: [{ Email: m.to }], Subject: m.subject, Text: m.body, Headers: { "Message-Id": `<${messageId}>`, ...(m.inReplyTo ? { "In-Reply-To": `<${m.inReplyTo}>` } : {}) } }) });
      if (!res.ok) throw new SendError(`Mail catcher refused the message (${res.status})`, true);
      return { externalId: ((await res.json()) as { ID: string }).ID, threadId: m.threadId ?? messageId, messageId };
    },
    async fetchSince(since) {
      const list = (await (await fetch(`${api}/search?limit=100&query=${encodeURIComponent(`to:"${mailbox}"`)}`, { signal: AbortSignal.timeout(10_000) })).json()) as { messages: { ID: string; Created: string }[] };
      return Promise.all(list.messages.filter((m) => new Date(m.Created) >= since).map(async (m) => {
        const [d, h] = await Promise.all([fetch(`${api}/message/${m.ID}`).then((r) => r.json()), fetch(`${api}/message/${m.ID}/headers`).then((r) => r.json())]);
        const reply = (h["In-Reply-To"]?.[0] as string | undefined)?.replace(/[<>]/g, "");
        return { externalId: m.ID, threadId: reply ?? d.MessageID ?? m.ID, from: address(d.From.Address), subject: d.Subject, body: d.Text, at: new Date(m.Created), messageId: d.MessageID ?? null };
      }));
    },
  };
}

type Part = { mimeType?: string; headers?: { name: string; value: string }[]; body?: { data?: string }; parts?: Part[] };
const text = (p: Part, type: string): string | null => (p.mimeType === type && p.body?.data ? Buffer.from(p.body.data, "base64url").toString("utf8") : p.parts?.map((x) => text(x, type)).find(Boolean) ?? null);
const strip = (html: string) => html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, "").replace(/<(br|\/p|\/div|\/tr)[^>]*>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
const encodeHeader = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v).toString("base64")}?=`);
export function rawMessage(m: Outgoing): string {
  if (/[\r\n]/.test(m.from + m.to + m.subject + (m.inReplyTo ?? ""))) throw new SendError("Line breaks are not allowed in email headers", true);
  return [`From: ${m.from}`, `To: ${m.to}`, `Subject: ${encodeHeader(m.subject)}`, ...(m.inReplyTo ? [`In-Reply-To: <${m.inReplyTo}>`, `References: <${m.inReplyTo}>`] : []),
    "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", Buffer.from(m.body).toString("base64").replace(/.{76}/g, "$&\r\n")].join("\r\n");
}

export const GOOGLE_SCOPES = ["openid", "email", "https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/calendar.readonly"];
export const googleConfigured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
export async function googleToken(params: Record<string, string>, http: typeof fetch = fetch): Promise<{ access_token: string; refresh_token?: string; id_token?: string; scope?: string }> {
  const res = await http("https://oauth2.googleapis.com/token", { method: "POST", signal: AbortSignal.timeout(15_000), body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID ?? "", client_secret: process.env.GOOGLE_CLIENT_SECRET ?? "", ...params }) });
  if (!res.ok) { const e = (await res.json().catch(() => ({}))) as { error?: string }; throw e.error === "invalid_grant" ? new ReconnectError("Google access was revoked or expired. Reconnect the mailbox.") : new Error(`Google sign-in failed (${res.status})`); }
  return res.json();
}

/** Gmail and Google Calendar. Covered by tests with a fake HTTP layer; needs a real OAuth client before it can be called verified. */
export function gmailProvider(refreshToken: string, http: typeof fetch = fetch): Provider {
  let token: string | null = null;
  const call = async (url: string, init: RequestInit = {}) => {
    token ??= (await googleToken({ grant_type: "refresh_token", refresh_token: refreshToken }, http)).access_token;
    return http(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) });
  };
  const get = async (url: string) => { const r = await call(url); if (r.status === 401) throw new ReconnectError("Google rejected the saved access. Reconnect the mailbox."); if (!r.ok) throw new Error(`Google request failed (${r.status})`); return r.json(); };
  const gmail = "https://gmail.googleapis.com/gmail/v1/users/me";
  return {
    async send(m) {
      const res = await call(`${gmail}/messages/send`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ raw: Buffer.from(rawMessage(m)).toString("base64url"), ...(m.threadId ? { threadId: m.threadId } : {}) }) });
      if (res.status === 429) throw new SendError("Gmail's sending limit was reached", true, true);
      if (res.status >= 400 && res.status < 500) throw new SendError(`Gmail refused the message (${res.status})`, true);
      if (!res.ok) throw new SendError(`Gmail returned an error (${res.status})`, false);
      const sent = (await res.json()) as { id: string; threadId: string };
      const meta = await get(`${gmail}/messages/${sent.id}?format=metadata&metadataHeaders=Message-ID`).catch(() => null) as { payload?: Part } | null;
      return { externalId: sent.id, threadId: sent.threadId, messageId: meta?.payload?.headers?.[0]?.value.replace(/[<>]/g, "") ?? null };
    },
    async fetchSince(since) {
      const ids: string[] = []; let page = "";
      do { const r = await get(`${gmail}/messages?maxResults=100&q=${encodeURIComponent(`in:inbox after:${Math.floor(since.getTime() / 1000)}`)}${page && `&pageToken=${page}`}`); ids.push(...(r.messages ?? []).map((m: { id: string }) => m.id)); page = r.nextPageToken ?? ""; } while (page && ids.length < 1000);
      const out: Incoming[] = [];
      for (const id of ids) {
        const m = (await get(`${gmail}/messages/${id}?format=full`)) as { threadId: string; internalDate: string; payload: Part };
        const h = (n: string) => m.payload.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? "";
        const html = text(m.payload, "text/html");
        out.push({ externalId: id, threadId: m.threadId, from: address(h("from")), subject: h("subject"), body: text(m.payload, "text/plain") ?? (html ? strip(html) : ""), at: new Date(Number(m.internalDate)), messageId: h("message-id").replace(/[<>]/g, "") || null });
      }
      return out;
    },
    async events(from, to) {
      const r = await get(`https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&showDeleted=true&maxResults=250&timeMin=${from.toISOString()}&timeMax=${to.toISOString()}`);
      return (r.items ?? []).filter((e: { start?: { dateTime?: string } }) => e.start?.dateTime).map((e: { id: string; summary?: string; start: { dateTime: string }; end: { dateTime: string }; location?: string; attendees?: { email: string; self?: boolean }[]; status: string }) => ({
        id: e.id, title: e.summary ?? "Meeting", start: new Date(e.start.dateTime), end: new Date(e.end.dateTime), location: e.location ?? null, attendees: (e.attendees ?? []).filter((a) => !a.self).map((a) => a.email.toLowerCase()), canceled: e.status === "cancelled" }));
    },
  };
}
