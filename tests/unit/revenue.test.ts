import { afterEach, describe, expect, it, vi } from "vitest";
import { gaps, suggestService } from "@/lib/findings";
import { band, DEFAULT_SCORING, score, type Facts } from "@/lib/scoring";
import { costMicros } from "@/server/revenue/ai";
import { grounded } from "@/server/revenue/propose";
import { parseList } from "@/server/revenue/research";
import { dataforseo, readVisiReport } from "@/server/revenue/services";
import { analyze, checkSite } from "@/server/revenue/site";
import { fetchPublic, isPublicAddress, robotsAllows, type Fetcher } from "@/server/revenue/web";

const words = `<p>${"Plain words about the business. ".repeat(10)}</p>`, state = (r: ReturnType<typeof analyze>, k: string) => r.findings.find((f) => f.key === k)!.state;

describe("web safety", () => {
  it("refuses private, loopback, link-local and tunnelled addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "::ffff:127.0.0.1", "fe80::1", "fd00::1", "2002:7f00:1::", "64:ff9b::7f00:1", "not-an-ip"]) expect(isPublicAddress(ip), ip).toBe(false);
    for (const ip of ["93.184.216.34", "2606:4700::1111"]) expect(isPublicAddress(ip), ip).toBe(true);
  });
  it("does not connect to local addresses, other ports, other protocols or addresses with credentials", async () => {
    for (const u of ["http://127.0.0.1/", "http://[::1]/", "http://localhost/", "http://2130706433/", "https://example.com:8443/", "file:///etc/passwd", "https://a:b@example.com/"]) await expect(fetchPublic(u), u).rejects.toThrow(/public/);
  });
  it("follows robots.txt: longest rule, own group, wildcards", () => {
    const r = "User-agent: *\nDisallow: /private\nAllow: /private/ok\nDisallow: /*.pdf$\n\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /";
    expect([robotsAllows(r, "x", "/"), robotsAllows(r, "x", "/private/a"), robotsAllows(r, "x", "/private/ok"), robotsAllows(r, "x", "/a/b.pdf"), robotsAllows(r, "x", "/a.pdf?x"), robotsAllows(r, "ClaudeBot"), robotsAllows("", "x")]).toEqual([true, false, true, false, true, false, true]);
  });
});

describe("site check", () => {
  it("reports what it saw and what it did not", () => {
    const r = analyze("https://a.example/", `<head><title>A &amp; B</title><meta name="viewport" content="x"><script type="application/ld+json">{"@type":"Plumber"}</script></head><h1>Hi</h1>${words}<a href="mailto:jane.doe@a.example">J</a><a href="mailto:info@a.example?subject=x">I</a><a href="tel:+1 512 555 0100">c</a>`, "User-agent: GPTBot\nDisallow: /");
    expect(r.findings.find((f) => f.key === "title")!.evidence).toBe('"A & B"');
    expect([state(r, "structured_data"), state(r, "contact"), state(r, "description"), state(r, "booking"), state(r, "ai_crawlers")]).toEqual(["seen", "seen", "not_seen", "not_seen", "not_seen"]);
    expect([r.email, r.phone]).toEqual(["info@a.example", "+1 512 555 0100"]);
  });
  it("never keeps a named person's address and ignores commented-out markup", () => {
    const r = analyze("https://a.example/", `<!-- <h1>Old</h1> -->${words}<a href="mailto:jane.doe@a.example">J</a>`, "");
    expect(r.email).toBeNull(); expect(state(r, "heading")).toBe("not_seen");
  });
  it("says unknown when the page needs JavaScript or robots.txt is unreadable", () => {
    const r = analyze("https://a.example/", `<title>App</title><div id="root"></div>`, null);
    expect([state(r, "heading"), state(r, "contact"), state(r, "ai_crawlers")]).toEqual(["unknown", "unknown", "unknown"]);
    expect(gaps(r.findings).map((f) => f.key)).toEqual(["description", "viewport"]);
  });
  it("does not read a page that robots.txt closes to it", async () => {
    const seen: string[] = [], f: Fetcher = async (url) => { seen.push(url); return { url, status: 200, type: "text/plain", body: "User-agent: *\nDisallow: /" }; };
    await expect(checkSite("https://a.example/", f)).rejects.toThrow("asks automated visitors"); expect(seen).toEqual(["https://a.example/robots.txt"]);
  });
  it("suggests a service only when something supports it", () => { expect(suggestService([], "SEO")).toBeNull(); expect(suggestService([{ key: "chat", area: "", label: "", state: "not_seen", evidence: "" }])).toBe("AI agent development"); });
});

describe("scoring", () => {
  const none: Facts = { gaps: null, visibility: null, repliedDays: null, metDays: null, activeDays: null, openDeals: 0, upcoming: 0, email: false, phone: false, title: false, company: false };
  it("reaches 100 with everything known and good, and 0 with nothing", () => {
    const c = { ...DEFAULT_SCORING, industries: ["plumb"], countries: ["US"], sizes: ["11-50"] };
    expect(score(c, { industry: "Plumbing", country: "US", size: "11-50", gaps: 5, visibility: 10, repliedDays: 1, metDays: 1, activeDays: 1, openDeals: 1, upcoming: 1, lifecycle: "sql", email: true, phone: true, title: true, company: true }).score).toBe(100);
    expect(score(c, none).score).toBe(0);
  });
  it("separates unknown from no", () => {
    const f = (x: Partial<Facts>) => score({ ...DEFAULT_SCORING, industries: ["dental"] }, { ...none, ...x }).factors.find((y) => y.key === "industry")!.state;
    expect([f({}), f({ industry: "Roofing" }), f({ industry: "Dental clinic" })]).toEqual(["unknown", "no", "yes"]);
  });
  it("uses the specified bands", () => expect([90, 89, 75, 74, 50, 49, 25, 24].map(band)).toEqual(["Highest priority", "High priority", "High priority", "Qualified", "Qualified", "Nurture", "Nurture", "Low priority"]));
});

it("keeps only suggestions that cite real findings", () => expect(grounded([{ finding_keys: ["title"] }, { finding_keys: ["title", "made_up"] }, { finding_keys: [] }], [{ key: "title", area: "", label: "", state: "seen", evidence: "" }])).toEqual([{ finding_keys: ["title"] }]));
it("reads pasted lists", () => expect(parseList('Acme Ltd, acme.example\nhttps://b.example/x\n\nno website here\n"C, Inc",c.example').map((x) => x.website)).toEqual(["https://acme.example", "https://b.example/x", "https://c.example"]));
it("prices known models and leaves others unknown", () => expect([costMicros("claude-opus-5-6", 1000, 1000), costMicros("other", 1, 1)]).toEqual([24_000, null]));
describe("VisiScan reports", () => {
  it("keeps measured scores and drops unmeasured ones", () => {
    const fix = [{ signalKey: "faq_schema", category: "SCHEMA", instructions: "Add FAQ markup" }], base = { visibility: { score: 41.6 }, readiness: { score: 70 }, fixPlan: fix };
    expect(readVisiReport({ ...base, provenance: { visibilityMeasured: true, mode: "live" } })).toMatchObject({ visibility: 42, readiness: 70, findings: [{ key: "visiscan:faq_schema", label: "Faq schema", state: "not_seen" }] });
    for (const x of [{ measurementUnavailable: true }, { provenance: { visibilityMeasured: false } }, { provenance: { mode: "mock" } }]) { const r = readVisiReport({ ...base, ...x }); expect(r.visibility).toBeNull(); expect(r.limits.join()).toContain("could not measure"); }
  });
});

describe("DataForSEO", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const answer = (task: object) => { const f = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ tasks: [task] })); vi.stubGlobal("fetch", f); return f; };
  it("sends one filtered search and reads the reported cost", async () => {
    const f = answer({ status_code: 20000, status_message: "Ok.", cost: 0.0134, result: [{ items: [{ title: "Acme", domain: "acme.example", cid: "1", address_info: { city: "Austin", country_code: "US" } }, { nonsense: true }] }] });
    expect(await dataforseo("me:pw")({ query: "plumber", country: "us", city: "Austin", limit: 5 })).toEqual({ costMicros: 13_400, items: [{ name: "Acme", website: "https://acme.example", industry: undefined, country: "US", region: undefined, city: "Austin", phone: undefined, ref: "1" }] });
    expect(JSON.parse(f.mock.calls[0][1].body as string)[0]).toMatchObject({ limit: 5, filters: [["domain", "<>", null], "and", ["address_info.country_code", "=", "US"], "and", ["address_info.city", "ilike", "Austin"]] });
  });
  it("reports a refused task", async () => { answer({ status_code: 40200, status_message: "Payment Required.", cost: 0 }); await expect(dataforseo("a:b")({ query: "x", limit: 1 })).rejects.toThrow("Payment Required"); });
});
