const digits = new Map<string, number>();
/** Decimal places for a currency (USD 2, JPY 0). */
export function minorDigits(currency: string): number {
  let d = digits.get(currency);
  if (d === undefined) {
    d = new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
    digits.set(currency, d);
  }
  return d;
}
export function money(minor: number, currency: string, compact = false): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency", currency, ...(compact ? { notation: "compact", maximumFractionDigits: 1 } : {}),
  }).format(minor / 10 ** minorDigits(currency));
}
/** Parses a typed amount to integer minor units without float error. Returns null when it is not a valid amount. */
export function toMinor(input: string, currency: string): number | null {
  const m = /^(\d+)(?:\.(\d+))?$/.exec(input.replace(/[,\s]/g, "") || "0");
  const d = minorDigits(currency);
  if (!m || (m[2]?.length ?? 0) > d) return null;
  const n = Number(m[1] + (m[2] ?? "").padEnd(d, "0"));
  return Number.isSafeInteger(n) ? n : null;
}
export const fromMinor = (minor: number, currency: string) => (minor / 10 ** minorDigits(currency)).toFixed(minorDigits(currency));

export function date(v: Date | string | null | undefined, tz: string, withTime = false): string {
  if (!v) return "";
  // A plain date has no time zone; format it in UTC so it never shifts a day.
  const plain = typeof v === "string" && v.length === 10;
  return new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric", ...(withTime && !plain ? { hour: "numeric", minute: "2-digit" } : {}), timeZone: plain ? "UTC" : tz,
  }).format(new Date(v));
}
export function ago(v: Date | string | null | undefined): string {
  if (!v) return "Never";
  const s = Math.round((new Date(v).getTime() - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, size] of [["year", 31536000], ["month", 2592000], ["day", 86400], ["hour", 3600], ["minute", 60]] as const)
    if (Math.abs(s) >= size) return rtf.format(Math.trunc(s / size), unit);
  return "just now";
}
/** Offset of tz from UTC at an instant, in ms. */
function offset(at: Date, tz: string): number {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at.getTime() / 1000) * 1000;
}
/** "2026-03-01T09:00" wall time in tz to a UTC Date. */
export function fromLocal(local: string, tz: string): Date {
  const utc = new Date(`${local}Z`);
  const guess = new Date(utc.getTime() - offset(utc, tz));
  return new Date(utc.getTime() - offset(guess, tz)); // second pass settles DST edges
}
/** UTC instant to a datetime-local input value in tz. */
export function toLocal(v: Date | string | null | undefined, tz: string): string {
  if (!v) return "";
  const d = new Date(v);
  return new Date(d.getTime() + offset(d, tz)).toISOString().slice(0, 16);
}
export const today = (tz: string, at = new Date()) => toLocal(at, tz).slice(0, 10);
export const slugify = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "business";
export function normalizeDomain(input: string | null | undefined): string | null {
  if (!input?.trim()) return null;
  try {
    const h = new URL(/^[a-z]+:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`).hostname.toLowerCase().replace(/^www\./, "");
    return h.includes(".") ? h : null;
  } catch {
    return null;
  }
}
/** Stops spreadsheet apps from executing exported text as a formula. */
export function csvCell(v: unknown): string {
  let s = v == null ? "" : v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.join("; ") : String(v);
  if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const fileSize = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
/** A length of time in one unit, for example "3 hours". */
export const span = (s: number | null) => { if (s === null) return "None yet"; const [n, u] = s < 3600 ? [Math.max(1, Math.round(s / 60)), "minute"] : s < 172800 ? [Math.round(s / 3600), "hour"] : [Math.round(s / 86400), "day"]; return `${n} ${u}${n === 1 ? "" : "s"}`; };
