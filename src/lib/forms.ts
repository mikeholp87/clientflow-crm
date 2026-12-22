import { z } from "zod";
import { normalizeDomain } from "./format";

/** Built-in questions fill the contact; every other question is kept with the submission. */
export const FIELD_KINDS = {
  name: "Name", email: "Email", phone: "Phone", company: "Company", website: "Website", industry: "Industry", budget: "Budget", service: "Service required", description: "Project description",
  consent: "Email permission", text: "Short answer", textarea: "Long answer", select: "Choice", checkbox: "Tick box",
} as const;
export type FieldKind = keyof typeof FIELD_KINDS;
export const CUSTOM_KINDS: FieldKind[] = ["text", "textarea", "select", "checkbox"];
export type FormField = { key: string; kind: FieldKind; label: string; required: boolean; options: string[] };

const field = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/), kind: z.enum(Object.keys(FIELD_KINDS) as [FieldKind, ...FieldKind[]]), label: z.string().trim().min(1, "Every question needs a label").max(300),
  required: z.boolean(), options: z.array(z.string().trim().min(1).max(120)).max(40),
}).refine((f) => f.kind !== "select" || f.options.length > 1, "A choice needs at least two options");
export const formFields = z.array(field).min(1).max(40).superRefine((list, c) => {
  const seen = new Set<string>();
  for (const f of list) {
    if (seen.has(f.key)) c.addIssue({ code: "custom", message: "Two questions are the same" });
    seen.add(f.key);
    if (!CUSTOM_KINDS.includes(f.kind) && f.key !== f.kind) c.addIssue({ code: "custom", message: "Unknown question" });
  }
  if (!list.some((f) => f.kind === "email" && f.required)) c.addIssue({ code: "custom", message: "A form needs a required email question. It is how a contact is recognized." });
});

const q = (kind: FieldKind, label: string = FIELD_KINDS[kind], required = false, options: string[] = [], key: string = kind): FormField => ({ key, kind, label, required, options });
const who = [q("name", "Name", true), q("email", "Email", true)], news = q("consent", "Email me news and offers. I can stop at any time.");
const contactBy = q("select", "How should we contact you?", false, ["Email", "Phone", "Video call"], "contact_by");
export const FORM_TEMPLATES: Record<string, { label: string; title: string; button: string; thanks: string; fields: FormField[] }> = {
  consulting: { label: "AI consulting inquiry", title: "Tell us about your project", button: "Send inquiry", thanks: "Thank you. We will read this and reply by email.", fields: [...who, q("company"), q("website"), q("industry"), q("service", "What do you need help with?", true, ["AI strategy", "Automation", "AI agents", "Training", "Something else"]), q("budget", "Budget", false, ["Under $2,500", "$2,500 to $10,000", "$10,000 to $25,000", "Over $25,000", "Not sure yet"]), q("description", "Describe the project", true), contactBy, news] },
  coaching: { label: "Coaching application", title: "Apply for coaching", button: "Send application", thanks: "Thank you. We will read your application and reply by email.", fields: [...who, q("website", "Website or channel"), q("textarea", "What do you want to achieve?", true, [], "goal"), q("textarea", "What have you tried so far?", false, [], "tried"), q("select", "When do you want to start?", false, ["Now", "Within three months", "Later"], "start_when"), q("budget"), news] },
  visibility: { label: "Free AI visibility assessment", title: "See how AI search describes your business", button: "Request assessment", thanks: "Thank you. We will review your site and email you the result.", fields: [...who, q("company", "Company", true), q("website", "Website", true), q("industry"), q("text", "Main competitors", false, [], "competitors"), news] },
  automation: { label: "Automation assessment", title: "Find out what you could automate", button: "Request assessment", thanks: "Thank you. We will reply by email.", fields: [...who, q("company", "Company", true), q("website"), q("select", "Team size", false, ["Just me", "2 to 10", "11 to 50", "Over 50"], "team_size"), q("textarea", "Which tasks take the most time?", true, [], "tasks"), q("text", "Tools you use today", false, [], "tools"), contactBy, news] },
  newsletter: { label: "Newsletter subscription", title: "Get the newsletter", button: "Subscribe", thanks: "You are subscribed.", fields: [q("name"), q("email", "Email", true), q("consent", "Email me the newsletter. I can stop at any time.", true)] },
  sponsorship: { label: "Sponsorship inquiry", title: "Sponsor a video", button: "Send inquiry", thanks: "Thank you. We will reply with availability.", fields: [...who, q("company", "Brand", true), q("website"), q("text", "Product to feature", true, [], "product"), q("budget"), q("text", "Preferred dates", false, [], "dates"), q("description", "Campaign details")] },
  demo: { label: "Software demo request", title: "Request a demo", button: "Request demo", thanks: "Thank you. We will email you to arrange a time.", fields: [...who, q("company", "Company", true), q("website"), q("phone"), q("text", "What would you like to see?", false, [], "interest"), news] },
  blank: { label: "Blank form", title: "Contact us", button: "Send", thanks: "Thank you. We received your message.", fields: [...who, q("description", "Message", true)] },
};

export type Submission = { name: string | null; email: string; phone: string | null; company: string | null; website: string | null; domain: string | null; industry: string | null; consent: boolean | null; answers: { label: string; value: string }[]; custom: Record<string, string> };
/** Checks what a visitor sent against the form as it is saved now, never against what the page claims it is. */
export function readAnswers(fields: FormField[], raw: Record<string, unknown>): { ok: true; data: Submission } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {}, got: Record<string, string> = {}, custom: Record<string, string> = {}, answers: Submission["answers"] = [];
  let consent: boolean | null = null;
  for (const f of fields) {
    const v = raw[f.key];
    if (f.kind === "consent" || f.kind === "checkbox") {
      const on = v === true;
      if (f.required && !on) errors[f.key] = "Tick this to continue";
      if (f.kind === "consent") consent = on; else custom[f.key] = on ? "Yes" : "No";
      answers.push({ label: f.label, value: on ? "Yes" : "No" }); continue;
    }
    const s = typeof v === "string" ? v.trim() : "", max = ["textarea", "description"].includes(f.kind) ? 5000 : 200;
    if (!s) { if (f.required) errors[f.key] = "Fill this in"; continue; }
    if (s.length > max) errors[f.key] = `Use ${max} characters or fewer`;
    else if (f.kind === "email" && !z.email().max(254).safeParse(s).success) errors[f.key] = "Enter a valid email address";
    else if (f.kind === "phone" && !/^[+()\d\s./-]{5,40}$/.test(s)) errors[f.key] = "Enter a valid phone number";
    else if (f.kind === "website" && !normalizeDomain(s)) errors[f.key] = "Enter a web address, for example example.com";
    else if (f.options.length && !f.options.includes(s)) errors[f.key] = "Choose one of the options";
    else { answers.push({ label: f.label, value: s }); if (["name", "email", "phone", "company", "website", "industry"].includes(f.kind)) got[f.kind] = s; else custom[f.key] = s; }
  }
  if (Object.keys(errors).length) return { ok: false, errors };
  const site = got.website ? (/^https?:\/\//i.test(got.website) ? got.website : `https://${got.website}`) : null;
  return { ok: true, data: { name: got.name ?? null, email: got.email.toLowerCase(), phone: got.phone ?? null, company: got.company ?? null, website: site, domain: normalizeDomain(site), industry: got.industry ?? null, consent, answers, custom } };
}

export type Visit = { at: string; source?: string; medium?: string; campaign?: string; content?: string; link?: string; referrer?: string; landing?: string };
const short = z.string().trim().min(1).max(200).optional().catch(undefined);
/** Addresses are kept without their query string, which can hold names, emails or tokens. */
const address = z.string().max(2000).transform((v) => { try { const u = new URL(v); return /^https?:$/.test(u.protocol) ? (u.origin + u.pathname).slice(0, 500) : undefined; } catch { return undefined; } }).optional().catch(undefined);
const visit = z.object({ at: z.iso.datetime(), source: short, medium: short, campaign: short, content: short, link: short, referrer: address, landing: address });
export const readVisits = (raw: unknown): Visit[] => (Array.isArray(raw) ? raw.slice(0, 5) : []).flatMap((v) => { const p = visit.safeParse(v); return p.success ? [p.data] : []; });

/** What this one page view shows by itself. Nothing is stored on the device. public/embed.js does the same on other websites. */
export function pageVisit(): Visit[] {
  if (optedOut()) return [];
  const p = new URLSearchParams(location.search), g = (k: string) => p.get(k) ?? undefined;
  let referrer: string | undefined;
  try { if (document.referrer && new URL(document.referrer).origin !== location.origin) referrer = document.referrer; } catch { /* unusable referrer */ }
  return [{ at: new Date().toISOString(), source: g("utm_source"), medium: g("utm_medium"), campaign: g("utm_campaign"), content: g("utm_content"), link: g("utm_id"), referrer, landing: location.origin + location.pathname }];
}
export const optedOut = () => (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true || navigator.doNotTrack === "1";

export function trackedUrl(l: { destination: string; source: string; medium: string; content: string; code: string }, utm: string): string {
  const u = new URL(l.destination);
  for (const [k, v] of Object.entries({ utm_source: l.source, utm_medium: l.medium, utm_campaign: utm, utm_content: l.content, utm_id: l.code })) if (v) u.searchParams.set(k, v);
  return u.toString();
}
export const embedCode = (base: string, id: string) => `<div data-automojic-form="${id}"></div>\n<script src="${base}/embed.js" async></script>`;

export const TICKET_STATUS = { new: "New", open: "Open", awaiting: "Awaiting customer", in_progress: "In progress", resolved: "Resolved", closed: "Closed" } as const;
export const TICKET_PRIORITY = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" } as const;
export const CHANNELS = { youtube: "YouTube", blog: "Blog", email: "Email", social: "Social media", ads: "Paid ads", event: "Event", partner: "Partner", other: "Other" } as const;
export const DIMENSIONS = { source: "Source", campaign: "Campaign", video: "YouTube video", article: "Blog article", website: "Website", landing: "Landing page" } as const;
