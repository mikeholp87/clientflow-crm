import { describe, expect, it } from "vitest";
import { addBusinessDays, build, check, FLOW_TEMPLATES, graphInput, problems, readSponsorEmail, render, type Graph } from "@/lib/flow";
import { bouncedAddress } from "@/server/comms/providers";

describe("workflow language", () => {
  it("ships templates that can all be published", () => {
    for (const [key, t] of Object.entries(FLOW_TEMPLATES)) { expect(problems(t.graph, t.kind), key).toEqual([]); expect(graphInput.safeParse(t.graph).success, key).toBe(true); }
  });
  it("refuses loops, forks, loose steps and missing settings", () => {
    const g = build("contact.created", [["add_tag", { tag: "a" }], ["score", {}]]);
    const has = (x: Graph, m: string, kind: "workflow" | "sequence" = "workflow") => expect(problems(x, kind).map((p) => p.message).join(" ")).toContain(m);
    has({ ...g, edges: [...g.edges, { from: "s2", to: "s1" }] }, "loop");
    has({ ...g, edges: [...g.edges, { from: "start", to: "s2" }] }, "two next steps");
    has({ ...g, edges: g.edges.slice(0, 1) }, "not connected");
    has(build("contact.created", [["add_tag", { tag: " " }]]), 'Fill in "Tag"');
    has(build("contact.created", [{ if: { field: "contact.lead_score", op: "contains", value: "5" }, yes: [["score", {}]] }]), "does not fit");
    expect(problems(build("form.submitted", [["score", {}]], { match: { form_id: "f" } }), "workflow")).toEqual([]); has(g, "started by adding contacts", "sequence");
    has(build("schedule", [["score", {}]], { config: { every: "week", day: "9", at: "25:00" } }), "Choose a day from 1 to 7");
  });
  it("never treats a missing fact as zero or as a match", () => {
    expect(check({ "deal.value": null }, { field: "deal.value", op: "lt", value: "100" })).toBe(false);
    expect(check({}, { field: "contact.tags", op: "contains", value: "vip" })).toBe(false);
    expect(check({ "contact.lead_score": 70 }, { field: "contact.lead_score", op: "gt", value: "60" })).toBe(true);
    expect(check({ "email.body": "Paid Partnership idea" }, { field: "email.body", op: "contains", value: "sponsor, paid partnership" })).toBe(true);
    expect(check({ "activity.last_at": new Date(Date.now() - 5 * 864e5) }, { field: "activity.last_at", op: "older", value: "3" })).toBe(true);
    expect(render("Hi {{contact.first_name}} {{x.y}}", { "contact.first_name": "Ana" })).toBe("Hi Ana ");
    expect(render("Hi {{x.y}}", {}, true)).toBe("Hi {{x.y}}");
  });
  it("skips weekends", () => { expect(addBusinessDays(new Date("2026-12-18T10:00:00Z"), 3, "UTC").toISOString()).toBe("2026-12-23T10:00:00.000Z"); });
  it("reads only what a sponsor wrote", () => {
    expect(readSponsorEmail("We offer $2.5k for a dedicated video and a newsletter mention.")).toEqual({ budget: 2500, currency: "USD", deliverables: ["Dedicated video", "Newsletter placement"] });
    expect(readSponsorEmail("Would you work with us?")).toEqual({ budget: null, currency: null, deliverables: [] });
  });
  it("recognizes permanent bounces only", () => {
    const from = "MAILER-DAEMON@mail.example";
    expect(bouncedAddress({ from, body: "Final-Recipient: rfc822; Gone@Client.example\nStatus: 5.1.1" })).toBe("gone@client.example");
    expect(bouncedAddress({ from, body: "Final-Recipient: rfc822; a@b.example\nStatus: 4.2.2" })).toBeNull();
    expect(bouncedAddress({ from: "someone@else.example", body: "Final-Recipient: rfc822; a@b.example 5.1.1" })).toBeNull();
  });
});
