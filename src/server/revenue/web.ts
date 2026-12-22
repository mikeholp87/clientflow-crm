import "server-only";
import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";

export const AGENT = "AutomojicCRM";
const MAX = 2_000_000;
const v4 = new BlockList(), v6 = new BlockList();
for (const [a, n] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) v4.addSubnet(a, n, "ipv4");
v6.addSubnet("2000::", 3, "ipv6"); // the only globally routable range, so this one is an allow list
const tunnels = new BlockList(); // can embed a private IPv4 address
for (const [a, n] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16]] as const) tunnels.addSubnet(a, n, "ipv6");
export function isPublicAddress(ip: string): boolean {
  const kind = isIP(ip);
  return kind === 4 ? !v4.check(ip, "ipv4") : kind === 6 ? v6.check(ip, "ipv6") && !tunnels.check(ip, "ipv6") : false;
}
export class FetchError extends Error {}
export type Fetched = { url: string; status: number; type: string; body: string };
export type Fetcher = (url: string) => Promise<Fetched>;

const publicLookup: LookupFunction = (h, o, cb) => dnsLookup(h, { ...o, all: true }, (e, list) => {
  if (e) return cb(e, "", 4);
  if (!list.length || list.some((a) => !isPublicAddress(a.address))) return cb(new FetchError("That address is not public."), "", 4);
  if (o.all) (cb as unknown as (e: null, l: typeof list) => void)(null, list); else cb(null, list[0].address, list[0].family);
});
/** A self-hosted n8n often lives on a private address. The server's operator, never a CRM user, can allow that. */
const privateAllowed = () => process.env.ALLOW_PRIVATE_WEBHOOKS === "1";
export function webhookProblem(raw: string): string | null {
  const u = URL.canParse(raw) ? new URL(raw) : null;
  if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password) return "Enter a full web address without a user name or password.";
  if (privateAllowed()) return null;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  return u.protocol !== "https:" ? "The address must start with https://." : isIP(host) && !isPublicAddress(host) ? "That address is not public." : null;
}
/** Posts JSON once. Redirects are not followed, and the answer's body is not read. Returns the HTTP status. */
export function postJson(raw: string, body: string, headers: Record<string, string>): Promise<number> {
  const bad = webhookProblem(raw); if (bad) return Promise.reject(new FetchError(bad));
  const url = new URL(raw);
  return new Promise((resolve, reject) => {
    const req = (url.protocol === "https:" ? https : http).request(url, { method: "POST", signal: AbortSignal.timeout(30_000), headers: { ...headers, "content-type": "application/json", "content-length": Buffer.byteLength(body), "user-agent": `${AGENT}/1.0` }, ...(privateAllowed() ? {} : { lookup: publicLookup }) },
      (res) => { resolve(res.statusCode ?? 0); res.destroy(); });
    req.on("error", reject); req.end(body);
  });
}
function once(url: URL, signal: AbortSignal): Promise<Fetched & { location?: string }> {
  return new Promise((resolve, reject) => {
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!/^https?:$/.test(url.protocol) || url.port || url.username || url.password) return reject(new FetchError("Only ordinary public web addresses can be checked."));
    if (isIP(host) && !isPublicAddress(host)) return reject(new FetchError("That address is not public."));
    const req = (url.protocol === "https:" ? https : http).get(url, {
      signal, headers: { "user-agent": `${AGENT}/1.0`, accept: "text/html,text/plain;q=0.8", "accept-encoding": "gzip, br" },
      // Checked inside the lookup the socket itself uses, so the address that was checked is the address connected to.
      lookup: publicLookup,
    }, (res) => {
      const chunks: Buffer[] = []; let size = 0;
      res.on("data", (c: Buffer) => { size += c.length; if (size > MAX) { req.destroy(new FetchError("The page is too large to check.")); return; } chunks.push(c); });
      res.on("error", reject);
      res.on("end", () => {
        try {
          const raw = Buffer.concat(chunks), enc = res.headers["content-encoding"], o = { maxOutputLength: MAX * 4 };
          const body = !raw.length ? raw : enc === "gzip" ? gunzipSync(raw, o) : enc === "br" ? brotliDecompressSync(raw, o) : enc === "deflate" ? inflateSync(raw, o) : raw;
          resolve({ url: url.href, status: res.statusCode ?? 0, type: res.headers["content-type"] ?? "", body: body.toString("utf8"), location: res.headers.location });
        } catch { reject(new FetchError("The page could not be read.")); }
      });
    });
    req.on("error", reject);
  });
}
/** Fetches one public page. Every redirect goes through the same address check. */
export const fetchPublic: Fetcher = async (start) => {
  const signal = AbortSignal.timeout(20_000);
  let url = new URL(start);
  try {
    for (let i = 0; i < 6; i++) {
      const r = await once(url, signal);
      if (r.status >= 300 && r.status < 400 && r.location) { url = new URL(r.location, url); continue; }
      return r;
    }
  } catch (e) {
    if (e instanceof FetchError) throw e;
    const code = (e as { code?: string }).code;
    throw new FetchError(signal.aborted ? "The website did not answer in time." : code === "ENOTFOUND" ? "The website address does not exist." : /CERT|SSL|TLS/.test(code ?? "") ? "The website's security certificate could not be verified." : "The website could not be reached.");
  }
  throw new FetchError("The website redirects too many times.");
};

/** Longest matching rule wins, and Allow wins a tie, as in RFC 9309. */
export function robotsAllows(robots: string, agent: string, path = "/"): boolean {
  const groups: { agents: string[]; rules: [boolean, string][] }[] = []; let open = false;
  for (const line of robots.split(/\r?\n/)) {
    const m = line.replace(/#.*/, "").match(/^\s*(user-agent|allow|disallow)\s*:\s*(.*?)\s*$/i); if (!m) continue;
    if (m[1].toLowerCase() === "user-agent") { if (!open) groups.push({ agents: [], rules: [] }); open = true; groups.at(-1)!.agents.push(m[2].toLowerCase()); }
    else { open = false; if (groups.length && m[2]) groups.at(-1)!.rules.push([m[1].toLowerCase() === "allow", m[2]]); }
  }
  const a = agent.toLowerCase(), mine = groups.filter((g) => g.agents.includes(a)), use = mine.length ? mine : groups.filter((g) => g.agents.includes("*"));
  const hit = use.flatMap((g) => g.rules).filter(([, p]) => matches(p, path)).sort((x, y) => y[1].length - x[1].length || Number(y[0]) - Number(x[0]))[0];
  return hit ? hit[0] : true;
}
function matches(pattern: string, path: string): boolean {
  const end = pattern.endsWith("$"), parts = (end ? pattern.slice(0, -1) : pattern).split("*");
  if (!path.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (const p of parts.slice(1)) { const i = path.indexOf(p, at); if (i < 0) return false; at = i + p.length; }
  return !end || at === path.length || (parts.length > 1 && path.endsWith(parts.at(-1)!));
}
