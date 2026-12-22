import { money } from "./format";
const PER: Record<string, string> = { month: "mo", quarter: "qtr", year: "yr" };
export const recurring = (d: { recurring_minor: number; recurring_interval: string; currency: string }) => (d.recurring_minor ? `${money(d.recurring_minor, d.currency)}/${PER[d.recurring_interval]}` : null);
