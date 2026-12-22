/** One priced line on a proposal, quote, contract or invoice. Percentages are basis points: 725 is 7.25%. */
export type Line = { product_id: string | null; description: string; quantity: number; unit_minor: number; discount_bp: number; tax_bp: number; interval: "month" | "quarter" | "year" | null };
export type Milestone = { label: string; percent: number; days: number };
/** Quantity has at most 3 decimals, so the exact product is computed in thousandths with integers before rounding once. */
export const lineNet = (l: Pick<Line, "quantity" | "unit_minor" | "discount_bp">) => {
  const n = BigInt(Math.round(l.quantity * 1000)) * BigInt(l.unit_minor) * BigInt(10_000 - l.discount_bp), d = BigInt(10_000_000);
  return Number((n + d / BigInt(2)) / d);
};
/** Tax is worked out once per rate on the sum, not per line, so many small lines do not add rounding errors. */
export function totals(lines: { net: number; tax_bp: number }[]): { subtotal: number; tax: number; total: number } {
  const by = new Map<number, number>(); for (const l of lines) by.set(l.tax_bp, (by.get(l.tax_bp) ?? 0) + l.net);
  const subtotal = lines.reduce((n, l) => n + l.net, 0), tax = [...by].reduce((n, [bp, net]) => n + Math.round((net * bp) / 10_000), 0);
  return { subtotal, tax, total: subtotal + tax };
}
export const lineTotals = (lines: Line[]) => totals(lines.map((l) => ({ net: lineNet(l), tax_bp: l.tax_bp })));
export const oneTime = (lines: Line[]) => lines.filter((l) => !l.interval), recurring = (lines: Line[]) => lines.filter((l) => l.interval);
/** Splits the one-time part of an accepted document into invoices. The last one takes the rounding remainder, so the net amounts always add up exactly. */
export function split(title: string, lines: Line[], schedule: Milestone[]): { label: string; days: number; lines: Line[] }[] {
  const once = oneTime(lines); if (!once.length) return [];
  if (schedule.length < 2) return [{ label: schedule[0]?.label ?? "", days: schedule[0]?.days ?? 0, lines: once }];
  const rates = [...new Set(once.map((l) => l.tax_bp))].map((bp) => ({ bp, net: once.filter((l) => l.tax_bp === bp).reduce((n, l) => n + lineNet(l), 0), used: 0 }));
  return schedule.map((m, i) => ({ label: m.label, days: m.days, lines: rates.flatMap((r) => {
    const amount = i === schedule.length - 1 ? r.net - r.used : Math.round((r.net * m.percent) / 100); r.used += amount;
    return amount > 0 ? [{ product_id: null, description: `${m.label} (${m.percent}%): ${title}`.slice(0, 500), quantity: 1, unit_minor: amount, discount_bp: 0, tax_bp: r.bp, interval: null }] : [];
  }) })).filter((x) => x.lines.length);
}
export const MONTHS = { month: 1, quarter: 3, year: 12 } as const;
export type InvoiceState = "draft" | "void" | "paid" | "overdue" | "partial" | "sent";
export function invoiceState(i: { status: string; total_minor: number; paid_minor: number; due_on: string | null }, today: string): InvoiceState {
  if (i.status !== "sent") return i.status as "draft" | "void";
  return i.paid_minor >= i.total_minor ? "paid" : i.due_on && i.due_on < today ? "overdue" : i.paid_minor > 0 ? "partial" : "sent";
}
export const INVOICE_STATE = { draft: "Draft", sent: "Sent", partial: "Partly paid", overdue: "Overdue", paid: "Paid", void: "Void" } as const;
export const PRICING = { one_time: "One-time", recurring: "Recurring", hourly: "Hourly", package: "Package" } as const;
export const METHODS = { bank_transfer: "Bank transfer", card: "Card", cash: "Cash", paypal: "PayPal", other: "Other" } as const;
export const SUBSCRIPTION = { active: "Active", trialing: "Trial", past_due: "Past due", paused: "Paused", canceled: "Canceled" } as const;
export const DOCUMENT = { proposal: "Proposal", quote: "Quote", contract: "Contract" } as const;
export type DocumentKind = keyof typeof DOCUMENT;
export const FORMATS = { dedicated: "Dedicated video", integration_60: "60-second integration", integration_90: "90-second integration", short: "YouTube Short", newsletter: "Newsletter placement", linkedin: "LinkedIn post", multi_video: "Multi-video agreement", affiliate: "Affiliate partnership" } as const;
export const SPONSOR_STATUS = { inquiry: "Inquiry", negotiating: "Negotiating", agreed: "Agreed", in_production: "In production", published: "Published", completed: "Completed", declined: "Declined" } as const;
export const SERVICE_CATEGORIES = ["AI consulting", "AI automation development", "n8n implementation", "Make implementation", "AI agent development", "Website optimization", "AI search visibility assessment", "SEO consulting", "YouTube coaching", "Business coaching", "SaaS subscriptions", "Sponsorship packages", "Monthly retainers", "Custom software development"];
