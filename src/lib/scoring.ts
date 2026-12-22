export const CATEGORIES = { fit: "Target customer fit", needs: "Evidence of service needs", engagement: "Recent engagement", intent: "Commercial intent", quality: "Contact information" } as const;
export type Category = keyof typeof CATEGORIES;
export type ScoringConfig = { weights: Record<Category, number>; industries: string[]; countries: string[]; sizes: string[] };
/** Starting assumption, editable per organization. */
export const DEFAULT_SCORING: ScoringConfig = { weights: { fit: 25, needs: 25, engagement: 20, intent: 20, quality: 10 }, industries: [], countries: [], sizes: [] };
export const BANDS = [[90, "Highest priority"], [75, "High priority"], [50, "Qualified"], [25, "Nurture"], [0, "Low priority"]] as const;
export const band = (score: number) => BANDS.find(([min]) => score >= min)![1];

export type Factor = { key: string; category: Category; label: string; max: number; points: number; state: "yes" | "partial" | "no" | "unknown"; evidence: string };
export type Facts = {
  industry?: string | null; country?: string | null; size?: string | null;
  gaps: number | null; visibility: number | null;
  repliedDays: number | null; metDays: number | null; activeDays: number | null;
  openDeals: number; upcoming: number; lifecycle?: string | null;
  email: boolean; phone: boolean; title: boolean; company: boolean;
};
/** Every point comes from a stated fact. Unknown facts earn nothing and are listed as unknown, never as a "no". */
export function score(c: ScoringConfig, f: Facts): { score: number; factors: Factor[] } {
  const factors: Factor[] = [];
  const add = (category: Category, key: string, label: string, share: number, value: number | null, evidence: string) => {
    const max = c.weights[category] * share;
    factors.push({ key, category, label, max: round(max), points: round(max * (value ?? 0)), state: value === null ? "unknown" : value >= 1 ? "yes" : value > 0 ? "partial" : "no", evidence });
  };
  const target = (key: string, label: string, list: string[], v: string | null | undefined, share: number) => {
    const hit = v && list.some((x) => v.toLowerCase().includes(x.toLowerCase()));
    add("fit", key, label, share, !list.length || !v ? null : hit ? 1 : 0, !list.length ? "No targets are set for this rule." : !v ? "Not recorded." : v);
  };
  target("industry", "Target industry", c.industries, f.industry, 0.4); target("country", "Target country", c.countries, f.country, 0.3);
  add("fit", "size", "Target company size", 0.3, !c.sizes.length || !f.size ? null : c.sizes.includes(f.size) ? 1 : 0, !c.sizes.length ? "No targets are set for this rule." : f.size ?? "Not recorded.");
  add("needs", "gaps", "Items not seen on the website", 0.6, f.gaps === null ? null : Math.min(1, f.gaps / 4), f.gaps === null ? "The website has not been checked." : `${f.gaps} not seen in the latest check.`);
  add("needs", "visibility", "Low AI visibility", 0.4, f.visibility === null ? null : f.visibility < 40 ? 1 : f.visibility < 70 ? 0.5 : 0, f.visibility === null ? "No VisiScan result." : `VisiScan visibility score ${f.visibility}.`);
  const ago = (d: number | null, max: number) => (d !== null && d <= max ? 1 : 0), when = (d: number | null, none: string) => (d === null ? none : `${d} day${d === 1 ? "" : "s"} ago.`);
  add("engagement", "replied", "Replied by email in the last 30 days", 0.5, ago(f.repliedDays, 30), when(f.repliedDays, "No reply recorded."));
  add("engagement", "met", "Met in the last 30 days", 0.3, ago(f.metDays, 30), when(f.metDays, "No completed meeting recorded."));
  add("engagement", "active", "Activity in the last 14 days", 0.2, ago(f.activeDays, 14), when(f.activeDays, "No activity recorded."));
  add("intent", "deal", "Has an open deal", 0.5, f.openDeals ? 1 : 0, `${f.openDeals} open.`); add("intent", "booked", "Has a meeting booked", 0.25, f.upcoming ? 1 : 0, `${f.upcoming} upcoming.`);
  add("intent", "stage", "Sales qualified or opportunity", 0.25, ["sql", "opportunity"].includes(f.lifecycle ?? "") ? 1 : 0, `Lifecycle stage: ${f.lifecycle ?? "none"}.`);
  for (const [k, label, share] of [["email", "Email address", 0.4], ["phone", "Phone number", 0.2], ["title", "Job title", 0.2], ["company", "Company", 0.2]] as const) add("quality", k, label, share, f[k] ? 1 : 0, f[k] ? "Recorded." : "Not recorded.");
  return { score: Math.min(100, Math.round(factors.reduce((n, x) => n + x.points, 0))), factors };
}
const round = (n: number) => Math.round(n * 100) / 100;
