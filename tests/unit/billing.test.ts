import { describe, expect, it } from "vitest";
import { invoiceState, lineNet, lineTotals, split, type Line } from "@/lib/billing";
const l = (x: Partial<Line> = {}): Line => ({ product_id: null, description: "Work", quantity: 1, unit_minor: 10_000, discount_bp: 0, tax_bp: 0, interval: null, ...x });

describe("line amounts", () => {
  it("rounds once, half up, with exact integer math", () => {
    expect(lineNet(l({ quantity: 1.5, unit_minor: 333 }))).toBe(500); // 499.5
    expect(lineNet(l({ quantity: 0.1, unit_minor: 5 }))).toBe(1); // 0.5
    expect(lineNet(l({ quantity: 3, discount_bp: 1250 }))).toBe(26_250);
    expect(lineNet(l({ quantity: 99_999_999, unit_minor: 10_000 }))).toBe(999_999_990_000);
  });
  it("taxes each rate on its sum, not line by line", () => {
    expect(lineTotals([l({ unit_minor: 10, tax_bp: 700 }), l({ unit_minor: 10, tax_bp: 700 }), l({ unit_minor: 10, tax_bp: 700 })])).toEqual({ subtotal: 30, tax: 2, total: 32 });
    expect(lineTotals([l({ tax_bp: 700 }), l()])).toEqual({ subtotal: 20_000, tax: 700, total: 20_700 });
  });
});
describe("payment schedule", () => {
  it("adds up exactly to the document, per tax rate, whatever the percentages", () => {
    const lines = [l({ unit_minor: 10_001 }), l({ unit_minor: 3_333, tax_bp: 700 }), l({ unit_minor: 5_000, interval: "month" })];
    const parts = split("Build", lines, [{ label: "A", percent: 33.33, days: 0 }, { label: "B", percent: 33.33, days: 30 }, { label: "C", percent: 33.34, days: 60 }]);
    expect(parts).toHaveLength(3);
    for (const bp of [0, 700]) expect(parts.flatMap((p) => p.lines).filter((x) => x.tax_bp === bp).reduce((n, x) => n + lineNet(x), 0)).toBe(bp ? 3_333 : 10_001);
  });
  it("keeps the original lines when there is one payment, and makes nothing from recurring lines alone", () => {
    expect(split("Build", [l()], [])).toEqual([{ label: "", days: 0, lines: [l()] }]);
    expect(split("Plan", [l({ interval: "month" })], [])).toEqual([]);
  });
});
it("derives the invoice state from the amounts and the date", () => {
  const i = { status: "sent", total_minor: 100, paid_minor: 0, due_on: "2026-01-10" };
  expect(invoiceState(i, "2026-01-10")).toBe("sent"); expect(invoiceState(i, "2026-01-11")).toBe("overdue");
  expect(invoiceState({ ...i, paid_minor: 40 }, "2026-01-01")).toBe("partial"); expect(invoiceState({ ...i, paid_minor: 100 }, "2026-02-01")).toBe("paid");
  expect(invoiceState({ ...i, status: "void" }, "2026-02-01")).toBe("void");
});
