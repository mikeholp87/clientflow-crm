import "server-only";
import { CHECKS, type Finding } from "@/lib/findings";
import { AGENT, FetchError, robotsAllows, type Fetcher } from "./web";

export type SiteResult = { url: string; findings: Finding[]; limits: string[]; email: string | null; phone: string | null; text: string };
const AI = ["GPTBot", "ClaudeBot", "PerplexityBot", "Google-Extended"];
const decode = (s: string) => s.replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, k: string) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " })[k]!).replace(/\s+/g, " ").trim();
const attr = (tag: string, name: string) => { const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i")); return m ? decode(m[1] ?? m[2] ?? m[3] ?? "") : null; };
const ROLE = /^(info|hello|contact|sales|office|enquiries|inquiries|admin|support|team|mail|bookings?|service|reception)@/i;

/** Reads one page's HTML. Regular expressions are enough here: each check looks for one well-known tag, and an unreadable page is reported as unknown. */
export function analyze(url: string, html: string, robots: string | null): SiteResult {
  const page = html.replace(/<!--[\s\S]*?-->/g, ""), bare = page.replace(/<(script|style|noscript|template)\b[\s\S]*?<\/\1>/gi, " ");
  const text = decode(bare.replace(/<[^>]+>/g, " ")), tags = (n: string) => page.match(new RegExp(`<${n}\\b[^>]*>`, "gi")) ?? [];
  const scripted = text.length < 200; // likely drawn by JavaScript, which this check does not run
  const links = tags("a").map((t) => attr(t, "href") ?? ""), sources = [...tags("script").map((t) => attr(t, "src") ?? ""), ...tags("iframe").map((t) => attr(t, "src") ?? "")];
  const findings: Finding[] = [];
  const add = (key: string, seen: string | null | undefined | false, missing: string, body = false) => findings.push({ key, area: CHECKS[key].area, label: CHECKS[key].label, state: seen ? "seen" : body && scripted ? "unknown" : "not_seen", evidence: seen ? seen.slice(0, 300) : body && scripted ? "The page needs JavaScript to show its content, so this could not be checked." : missing });
  add("https", url.startsWith("https:") && "The page loads over HTTPS.", "The page loads over HTTP.");
  const title = decode(page.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ""), meta = (n: string) => tags("meta").find((t) => (attr(t, "name") ?? "").toLowerCase() === n);
  add("title", title && `"${title}"`, "No title tag with text.");
  const desc = attr(meta("description") ?? "", "content"); add("description", desc && `"${desc}"`, "No meta description.");
  const h1 = decode((bare.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "").replace(/<[^>]+>/g, " ")); add("heading", h1 && `"${h1}"`, "No h1 heading with text.", true);
  add("viewport", meta("viewport") && "A viewport tag is present.", "No viewport tag.");
  const types = new Set<string>();
  for (const m of page.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) try { JSON.stringify(JSON.parse(m[1]), (k, v) => { if (k === "@type") for (const t of [v].flat()) if (typeof t === "string") types.add(t); return v; }); } catch { /* invalid markup is not counted */ }
  if (/\sitemtype\s*=/i.test(page)) types.add("microdata");
  add("structured_data", types.size > 0 && `Types found: ${[...types].slice(0, 10).join(", ")}.`, "No JSON-LD or microdata on this page.", true);
  const blocked = robots === null ? [] : AI.filter((a) => !robotsAllows(robots, a));
  if (robots === null) findings.push({ key: "ai_crawlers", area: CHECKS.ai_crawlers.area, label: CHECKS.ai_crawlers.label, state: "unknown", evidence: "robots.txt could not be read." }, { key: "sitemap", area: CHECKS.sitemap.area, label: CHECKS.sitemap.label, state: "unknown", evidence: "robots.txt could not be read." });
  else { add("ai_crawlers", !blocked.length && `robots.txt does not block ${AI.join(", ")}.`, `robots.txt blocks ${blocked.join(", ")}.`); add("sitemap", robots.match(/^\s*sitemap\s*:\s*(\S+)/im)?.[1], "No sitemap line in robots.txt."); }
  const mail = links.filter((l) => /^mailto:/i.test(l)).map((l) => { try { return decodeURIComponent(l.slice(7).split("?")[0]).trim().toLowerCase(); } catch { return ""; } }), tel = links.find((l) => /^tel:/i.test(l))?.slice(4).trim();
  const form = /<form\b[\s\S]*?<(textarea|input[^>]*type\s*=\s*["']?email)/i.test(page);
  add("contact", [form && "a form", mail.length > 0 && "an email link", tel && "a phone link"].filter(Boolean).join(", "), "No form, email link or phone link on this page.", true);
  const all = [...links, ...sources].join(" ");
  add("booking", all.match(/\b(calendly\.com|cal\.com|acuityscheduling\.com|squareup\.com\/appointments|setmore\.com|simplybook|booksy\.com|zocdoc\.com|opentable\.com)/i)?.[1] ?? links.find((l) => /\/(book|booking|appointments?|schedule)(\b|-)/i.test(l)), "No link to a known booking service or booking page.", true);
  add("chat", all.match(/\b(intercom|crisp\.chat|tawk\.to|drift|livechatinc|zdassets|tidio|hs-scripts|gorgias|voiceflow)/i)?.[1], "No known chat widget in the page source. Others may exist.", true);
  return {
    url, findings, text: text.slice(0, 6000),
    // Named people's addresses are personal data, so only shared mailboxes are kept.
    email: mail.find((m) => ROLE.test(m) && /^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$/.test(m)) ?? null, phone: tel && /^[+\d][\d\s().-]{5,30}$/.test(tel) ? tel : null,
    limits: ["Only the first page of the website was checked, once.", "JavaScript was not run, so parts added by scripts may be missed.", "Nothing is known about the company's internal systems.", ...(scripted ? ["This page shows very little without JavaScript, so several checks are unknown."] : [])],
  };
}
export async function checkSite(url: string, fetcher: Fetcher): Promise<SiteResult> {
  const robots = await fetcher(new URL("/robots.txt", url).href).then((r) => (r.status < 300 ? (/html/i.test(r.type) ? "" : r.body) : r.status < 500 ? "" : null), (e) => { if (e instanceof FetchError) return null; throw e; });
  if (robots && !robotsAllows(robots, AGENT, new URL(url).pathname)) throw new FetchError("This website asks automated visitors not to read this page, so it was not checked.");
  const page = await fetcher(url);
  if (page.status >= 400) throw new FetchError(`The website answered with error ${page.status}.`);
  if (!/html/i.test(page.type)) throw new FetchError("The address does not return a web page.");
  return analyze(page.url, page.body, robots);
}
