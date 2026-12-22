import { describe, expect, it } from "vitest";
import { csvCell, date, fromLocal, fromMinor, money, normalizeDomain, toLocal, toMinor } from "@/lib/format";
import { detectMapping, detectSource, parseRow } from "@/lib/import-fields";
import { companyInput, contactInput } from "@/lib/schemas";
import { resolveRange } from "@/server/crm/dashboard";

describe("money", () => {
  it("converts typed amounts to minor units exactly", () => {
    expect(toMinor("19.99", "USD")).toBe(1999);
    expect(toMinor("1,234.5", "USD")).toBe(123450);
    expect(toMinor("1.1", "USD")).toBe(110);
    expect(toMinor("", "USD")).toBe(0);
    expect(toMinor("500", "JPY")).toBe(500);
  });
  it("rejects amounts the currency cannot hold", () => {
    for (const [v, c] of [["1.999", "USD"], ["5.5", "JPY"], ["-1", "USD"], ["abc", "USD"], ["1e5", "USD"], ["99999999999999999", "USD"]]) expect(toMinor(v, c)).toBeNull();
  });
  it("formats by currency", () => { expect(money(123456, "USD")).toBe("$1,234.56"); expect(money(500, "JPY")).toBe("¥500"); expect(fromMinor(1999, "USD")).toBe("19.99"); });
});
describe("time zones", () => {
  it("round-trips local times, including Thailand and US daylight saving", () => {
    expect(fromLocal("2026-03-01T09:00", "Asia/Bangkok").toISOString()).toBe("2026-03-01T02:00:00.000Z");
    expect(fromLocal("2026-07-01T09:00", "America/New_York").toISOString()).toBe("2026-07-01T13:00:00.000Z");
    expect(fromLocal("2026-03-08T12:00", "America/New_York").toISOString()).toBe("2026-03-08T16:00:00.000Z");
    expect(toLocal(fromLocal("2026-11-01T18:30", "America/New_York"), "America/New_York")).toBe("2026-11-01T18:30");
  });
  it("never shifts a plain date", () => expect(date("2026-01-15", "America/Los_Angeles")).toBe("Jan 15, 2026"));
  it("resolves ranges in the user's zone", () => {
    const now = new Date("2026-03-01T03:00:00Z"); // still Feb 28 in New York
    expect(resolveRange({ range: "today" }, "America/New_York", now)).toMatchObject({ from: "2026-02-28", to: "2026-02-28" });
    expect(resolveRange({ range: "last_month" }, "Asia/Bangkok", now)).toMatchObject({ from: "2026-02-01", to: "2026-02-28" });
    expect(resolveRange({ range: "quarter" }, "UTC", now)).toMatchObject({ from: "2026-01-01" });
    expect(resolveRange({ range: "custom", from: "2026-05-01", to: "2026-01-01" }, "UTC", now).key).toBe("30d");
  });
});
describe("input safety", () => {
  it("neutralizes spreadsheet formulas on export", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)"); expect(csvCell("@x")).toBe("'@x"); expect(csvCell(-5)).toBe("-5"); expect(csvCell('a"b,c')).toBe('"a""b,c"');
  });
  it("normalizes domains", () => { expect(normalizeDomain("https://www.Example.com/a")).toBe("example.com"); expect(normalizeDomain("localhost")).toBeNull(); expect(normalizeDomain("")).toBeNull(); });
  it("rejects script URLs", () => {
    expect(companyInput.safeParse({ name: "A", website: "javascript:alert(1)" }).success).toBe(false);
    expect(companyInput.parse({ name: "A", website: "example.com" }).website).toBe("https://example.com");
  });
  it("needs a name or an email", () => { expect(contactInput.safeParse({ first_name: "", last_name: "" }).success).toBe(false); expect(contactInput.safeParse({ first_name: "", last_name: "", emails: ["a@b.example"] }).success).toBe(true); });
});
describe("CSV import parsing", () => {
  it("recognizes exports", () => { expect(detectSource(["Record ID", "First Name"])).toBe("hubspot"); expect(detectSource(["E-mail 1 - Value"])).toBe("google"); expect(detectMapping(["Email Address", "First Name", "x"])).toEqual({ "Email Address": "email", "First Name": "first_name" }); });
  it("splits names and emails", () => expect(parseRow({ n: "Ada King Lovelace", e: "A@x.example; b@x.example" }, { n: "full_name", e: "email" })).toMatchObject({ first_name: "Ada", last_name: "King Lovelace", emails: ["a@x.example", "b@x.example"] }));
  it("explains bad rows", () => { expect(() => parseRow({ e: "nope" }, { e: "email" })).toThrow("Invalid email"); expect(() => parseRow({ e: "" }, { e: "email" })).toThrow("no name"); });
  it("drops non-http links", () => expect(parseRow({ n: "A", w: "javascript:alert(1)" }, { n: "first_name", w: "website" }).website).toBeNull());
});
