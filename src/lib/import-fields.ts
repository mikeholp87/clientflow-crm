/** Fields a CSV column can map to, with header spellings used by HubSpot, HighLevel, Google Contacts and generic exports. */
export const IMPORT_FIELDS = {
  first_name: ["first name", "firstname", "given name"],
  last_name: ["last name", "lastname", "surname", "family name"],
  full_name: ["name", "full name", "contact name"],
  email: ["email", "email address", "e-mail", "e-mail 1 - value", "primary email"],
  email_2: ["e-mail 2 - value", "additional emails", "additional email addresses", "secondary email"],
  phone: ["phone", "phone number", "mobile", "mobile phone number", "phone 1 - value"],
  company: ["company", "company name", "business name", "associated company", "organization name", "organization 1 - name"],
  job_title: ["job title", "title", "organization title", "organization 1 - title", "position"],
  website: ["website", "website url", "website 1 - value"],
  linkedin_url: ["linkedin", "linkedin url", "linkedin bio"],
  country: ["country", "country/region", "address 1 - country"],
  city: ["city", "address 1 - city"],
  lifecycle_stage: ["lifecycle stage"],
  source: ["source", "lead source", "original source"],
  tags: ["tags", "labels", "group membership"],
  note: ["notes", "note"],
  external_id: ["record id", "contact id", "id", "external id", "record id - contact"],
  updated_at: ["last modified date", "updated", "updated at", "last updated"],
} as const;
export type ImportField = keyof typeof IMPORT_FIELDS;
export const IMPORT_LABELS: Record<ImportField, string> = {
  first_name: "First name", last_name: "Last name", full_name: "Full name (split)", email: "Email", email_2: "Additional emails", phone: "Phone", company: "Company",
  job_title: "Job title", website: "Website", linkedin_url: "LinkedIn", country: "Country", city: "City", lifecycle_stage: "Lifecycle stage", source: "Lead source",
  tags: "Tags", note: "Note", external_id: "External ID", updated_at: "Last updated in source",
};
export function detectMapping(headers: string[]): Record<string, ImportField> {
  const used = new Set<string>(), out: Record<string, ImportField> = {};
  for (const h of headers) {
    const key = h.trim().toLowerCase();
    const hit = (Object.keys(IMPORT_FIELDS) as ImportField[]).find((f) => !used.has(f) && (IMPORT_FIELDS[f] as readonly string[]).includes(key));
    if (hit) { out[h] = hit; used.add(hit); }
  }
  return out;
}
export function detectSource(headers: string[]): string {
  const h = new Set(headers.map((x) => x.trim().toLowerCase()));
  if (h.has("e-mail 1 - value") || h.has("group membership")) return "google";
  if (h.has("record id") || h.has("record id - contact")) return "hubspot";
  if (h.has("contact id") && h.has("business name")) return "highlevel";
  return "csv";
}

export type ParsedRow = {
  first_name: string; last_name: string; emails: string[]; phone: string | null; company: string | null; job_title: string | null; website: string | null;
  linkedin_url: string | null; country: string | null; city: string | null; lifecycle_stage: string | null; source: string | null; tags: string[]; note: string | null;
  external_id: string | null; updated_at: Date | null;
};
const EMAIL = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;
const STAGES: Record<string, string> = {
  subscriber: "subscriber", lead: "lead", marketingqualifiedlead: "mql", mql: "mql", salesqualifiedlead: "sql", sql: "sql", opportunity: "opportunity",
  customer: "customer", repeatcustomer: "repeat_customer", formercustomer: "former_customer", evangelist: "partner", partner: "partner", other: "other",
};
/** Validates one CSV row. Throws an Error with a readable reason when the row cannot be imported. */
export function parseRow(data: Record<string, string>, mapping: Record<string, string>): ParsedRow {
  const v: Partial<Record<ImportField, string>> = {};
  for (const [h, f] of Object.entries(mapping)) {
    // Undo the leading apostrophe our own (and other) exports add to neutralize formulas.
    const cell = (data[h] ?? "").trim().replace(/^'(?=[=+\-@])/, "");
    if (cell) v[f as ImportField] = cell.slice(0, 5000);
  }
  const emails = [...(v.email ?? "").split(/[;,]|:::/), ...(v.email_2 ?? "").split(/[;,]|:::/)].map((e) => e.trim().toLowerCase()).filter(Boolean);
  const bad = emails.find((e) => !EMAIL.test(e) || e.length > 254);
  if (bad) throw new Error(`Invalid email address: ${bad.slice(0, 80)}`);
  let first = v.first_name ?? "", last = v.last_name ?? "";
  if (!first && !last && v.full_name) {
    const i = v.full_name.indexOf(" ");
    [first, last] = i < 0 ? [v.full_name, ""] : [v.full_name.slice(0, i), v.full_name.slice(i + 1).trim()];
  }
  if (!first && !last && !emails.length) throw new Error("Row has no name and no email address");
  const link = (s?: string) => (!s ? null : /^https?:\/\//i.test(s) ? s : /^[a-z][a-z0-9+.-]*:/i.test(s) ? null : `https://${s}`);
  const updated = v.updated_at ? new Date(v.updated_at) : null;
  return {
    first_name: first.slice(0, 100), last_name: last.slice(0, 100), emails: [...new Set(emails)], phone: v.phone && v.phone.length >= 3 ? v.phone.slice(0, 40) : null,
    company: v.company?.slice(0, 200) ?? null, job_title: v.job_title?.slice(0, 200) ?? null, website: link(v.website), linkedin_url: link(v.linkedin_url),
    country: v.country?.slice(0, 100) ?? null, city: v.city?.slice(0, 100) ?? null,
    lifecycle_stage: v.lifecycle_stage ? (STAGES[v.lifecycle_stage.toLowerCase().replace(/[^a-z]/g, "")] ?? null) : null,
    source: v.source?.slice(0, 80) ?? null, tags: (v.tags ?? "").split(/[;,]|:::/).map((t) => t.trim().replace(/^\* /, "").slice(0, 50)).filter(Boolean).slice(0, 20),
    note: v.note ?? null, external_id: v.external_id?.slice(0, 200) ?? null, updated_at: updated && !Number.isNaN(+updated) ? updated : null,
  };
}
