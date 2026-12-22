/** "not_seen" means only that one page was checked and this was not on it. It is evidence for a conversation, not proof of a problem. */
export type Finding = { key: string; area: string; label: string; state: "seen" | "not_seen" | "unknown"; evidence: string; advice?: string };
export const FINDING_STATE = { seen: "Seen", not_seen: "Not seen on this page", unknown: "Unknown" } as const;
type Info = { area: string; label: string; implication: string; advice: string; service: string };
export const CHECKS: Record<string, Info> = {
  https: { area: "Trust", label: "Secure connection", implication: "Browsers mark pages without HTTPS as not secure.", advice: "Serve every page over HTTPS and redirect HTTP to it.", service: "Website optimization" },
  title: { area: "Search", label: "Page title", implication: "Search results usually show the page title.", advice: "Add a title that names the business and its main service.", service: "SEO consulting" },
  description: { area: "Search", label: "Meta description", implication: "Search engines may choose their own summary for the page.", advice: "Write a short description for the page.", service: "SEO consulting" },
  heading: { area: "Search", label: "Main heading", implication: "Readers and search tools use the main heading to understand the page.", advice: "Add one main heading that says what the business does.", service: "SEO consulting" },
  viewport: { area: "Mobile", label: "Mobile viewport setting", implication: "Without it, phones may show a shrunken desktop layout.", advice: "Add a mobile viewport setting and check the layout on a phone.", service: "Website optimization" },
  structured_data: { area: "AI and search", label: "Structured data", implication: "Structured data states facts such as services and opening hours in a form that software can read.", advice: "Add schema.org markup for the business and its services.", service: "AI search visibility assessment" },
  ai_crawlers: { area: "AI and search", label: "AI crawlers allowed", implication: "Assistants that respect robots.txt cannot read a site that blocks them. Blocking can be a deliberate choice.", advice: "Confirm whether blocking AI crawlers is intended.", service: "AI search visibility assessment" },
  sitemap: { area: "Search", label: "Sitemap listed in robots.txt", implication: "A sitemap helps search engines find every page. It may exist without being listed there.", advice: "Publish a sitemap and list it in robots.txt.", service: "SEO consulting" },
  contact: { area: "Lead capture", label: "Contact form, email or phone link", implication: "Visitors may need extra steps to get in touch from this page.", advice: "Put a contact option on the first page.", service: "Website optimization" },
  booking: { area: "Lead capture", label: "Online booking link", implication: "Visitors may have to call or write to arrange a time.", advice: "Offer online booking if appointments matter to the business.", service: "AI automation development" },
  chat: { area: "Lead capture", label: "Chat widget", implication: "Questions outside opening hours may wait for a reply.", advice: "Consider a chat assistant for common questions.", service: "AI agent development" },
};
export const implication = (f: Finding) => CHECKS[f.key]?.implication ?? "";
export const advice = (f: Finding) => f.advice ?? CHECKS[f.key]?.advice ?? "";
export const gaps = (list: Finding[]) => list.filter((f) => f.state === "not_seen");
/** Only suggests work that something observed on the site supports. */
export function suggestService(list: Finding[], target = ""): string | null {
  const g = gaps(list); if (!g.length) return null;
  if (target) return target;
  const n = new Map<string, number>(); for (const f of g) { const s = CHECKS[f.key]?.service ?? "AI search visibility assessment"; n.set(s, (n.get(s) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1])[0][0];
}
