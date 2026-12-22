import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { embedCode, FORM_TEMPLATES, formFields, readAnswers, readVisits, trackedUrl } from "@/lib/forms";
import { zipOne } from "@/server/zip";

const fields = FORM_TEMPLATES.consulting.fields;
describe("public forms", () => {
  it("ships templates that can be saved, and refuses broken forms", () => {
    for (const [k, t] of Object.entries(FORM_TEMPLATES)) expect(formFields.safeParse(t.fields).success, k).toBe(true);
    const email = FORM_TEMPLATES.blank.fields[1];
    for (const bad of [[], [{ ...email, required: false }], [email, email], [email, { ...email, key: "x", kind: "phone" }], [email, { ...email, key: "q", kind: "select", options: ["one"] }]]) expect(formFields.safeParse(bad).success).toBe(false);
  });
  it("checks answers against the saved form and ignores anything it did not ask for", () => {
    const r = readAnswers(fields, { service: "Automation", description: "Help", name: " Ann Lee ", email: "ANN@Shop.example", website: "shop.example/x?token=1", consent: "yes", admin: "true" });
    expect(r).toMatchObject({ ok: true, data: { name: "Ann Lee", email: "ann@shop.example", domain: "shop.example", consent: false } });
    expect(JSON.stringify(r)).not.toContain("admin");
    expect(readAnswers(fields, { name: "", email: "nope", website: "javascript:alert(1)" })).toMatchObject({ ok: false, errors: { name: "Fill this in", email: expect.any(String), website: expect.any(String) } });
  });
  it("keeps addresses of visits without their query, and drops what is not a visit", () => {
    expect(readVisits([{ at: "2026-01-01T00:00:00.000Z", source: "youtube", referrer: "https://a.example/p?email=x@y.z#t", landing: "javascript:alert(1)" }, { at: "soon" }, "x"]))
      .toEqual([{ at: "2026-01-01T00:00:00.000Z", source: "youtube", referrer: "https://a.example/p" }]);
    expect(readVisits("x")).toEqual([]);
  });
  it("adds tracking to a link and keeps its own parameters", () => {
    const u = new URL(trackedUrl({ destination: "https://a.example/p?x=1", source: "youtube", medium: "video", content: "", code: "abc" }, "launch"));
    expect(Object.fromEntries(u.searchParams)).toEqual({ x: "1", utm_source: "youtube", utm_medium: "video", utm_campaign: "launch", utm_id: "abc" });
    expect(embedCode("https://crm.example", "id")).toContain('src="https://crm.example/embed.js"');
  });
});

/** Runs the real embed script against a small stand-in for a browser. */
function site(url: string, o: { gpc?: boolean; store?: Record<string, string>; referrer?: string } = {}) {
  const store = o.store ?? {}, sent: unknown[] = [], hear: Record<string, (e: unknown) => void> = {}, frame = { style: {} as Record<string, string>, contentWindow: { postMessage: (m: unknown, to: string) => sent.push({ m, to }) } };
  const div = { a: { "data-automojic-form": "00000000-0000-4000-8000-000000000001" } as Record<string, string>, getAttribute(k: string) { return this.a[k] ?? null; }, setAttribute(k: string, v: string) { this.a[k] = v; }, appendChild() {} };
  const w: Record<string, unknown> = { URL, URLSearchParams, Date, JSON, CustomEvent, location: new URL(url), navigator: { globalPrivacyControl: o.gpc }, localStorage: { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; }, removeItem: (k: string) => { delete store[k]; } },
    addEventListener: (k: string, f: (e: unknown) => void) => { hear[k] = f; }, document: { currentScript: { src: "https://crm.example/embed.js" }, referrer: o.referrer ?? "", readyState: "complete", querySelectorAll: () => [div], createElement: () => frame, dispatchEvent: () => true } };
  w.window = w; runInNewContext(readFileSync("public/embed.js", "utf8"), w);
  const ask = (origin = "https://crm.example") => { sent.length = 0; hear.message({ origin, source: frame.contentWindow, data: { automojic: "height", height: 700 } }); return sent[0] as { m: { visits: { source?: string; landing: string }[] }; to: string } | undefined; };
  return { store, ask, frame, consent: (w.AutomojicForms as { consent: (v: boolean) => void }).consent };
}
describe("embed script", () => {
  it("stores nothing before consent, remembers first and latest visit after it, and forgets on refusal", () => {
    const store = {}, a = site("https://shop.example/a?utm_source=youtube&email=me@x.example", { store });
    expect(a.ask()?.m.visits).toMatchObject([{ source: "youtube", landing: "https://shop.example/a" }]); expect(store).toEqual({}); expect(a.frame.style.height).toBe("700px");
    a.consent(true); expect(JSON.stringify(store)).not.toContain("me@x");
    const b = site("https://shop.example/b", { store, referrer: "https://shop.example/a" }); b.consent(true); expect(b.ask()?.m.visits).toHaveLength(1);
    const c = site("https://shop.example/c?utm_source=news", { store }); c.consent(true); expect(c.ask()?.m.visits.map((v) => v.source)).toEqual(["youtube", "news"]);
    c.consent(false); expect(store).toEqual({});
  });
  it("respects Global Privacy Control and answers only its own form", () => {
    const a = site("https://shop.example/a?utm_source=youtube", { gpc: true }); a.consent(true);
    expect(a.ask()?.m.visits).toEqual([]); expect(a.store).toEqual({}); expect(a.ask()?.to).toBe("https://crm.example"); expect(a.ask("https://evil.example")).toBeUndefined();
  });
});
it("builds a zip with the right name, size and checksum", () => {
  const z = zipOne("a/b.php", Buffer.from("<?php"));
  expect(z.readUInt32LE(0)).toBe(0x04034b50); expect(z.readUInt32LE(14)).toBe(crc32("<?php")); expect(z.subarray(30, 42).toString()).toBe("a/b.php<?php"); expect(z.readUInt32LE(z.length - 6)).toBe(42);
});
