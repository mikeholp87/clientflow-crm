import { beforeAll, describe, expect, it } from "vitest";
import { withUser } from "@/server/db";
import { bulkContacts, createContact, findDuplicates, listContacts, updateContact } from "@/server/crm/contacts";
import { loadDashboard } from "@/server/crm/dashboard";
import { createCompany, createDeal, getDeal, move, timeline, updateCompany } from "@/server/crm/records";
import { companyInput, moveDeal } from "@/lib/schemas";
import { addMember, admin, deal, newOrg, person, type Org } from "./helpers";

let o: Org;
beforeAll(async () => { o = await newOrg(); });
const as = <T,>(fn: Parameters<typeof withUser<T>>[1]) => withUser(o.owner, fn);
const step = (id: string, stage: string, x = {}) => moveDeal.parse({ id, stage_id: o.stage(stage), ...x });

describe("contacts and companies", () => {
  it("keeps one primary email and replaces the only email on an email-only contact", async () => as(async (tx) => {
    const id = await createContact(tx, o.ctx, person({ emails: ["first@x.example", "second@x.example"] }));
    await updateContact(tx, o.ctx, id, person({ emails: ["third@x.example"] }));
    expect((await tx`select primary_email::text, emails_text from contacts where id = ${id}`)[0]).toEqual({ primary_email: "third@x.example", emails_text: "third@x.example" });
    await updateContact(tx, o.ctx, id, person({ emails: ["fourth@x.example", "third@x.example"] }));
    expect((await tx`select primary_email::text as e from contacts where id = ${id}`)[0].e).toBe("fourth@x.example");
  }));
  it("refuses a second contact with the same email, ignoring case", async () => {
    await as((tx) => createContact(tx, o.ctx, person({ first_name: "A", emails: ["same@x.example"] })));
    await expect(as((tx) => createContact(tx, o.ctx, person({ first_name: "B", emails: ["SAME@x.example"] })))).rejects.toMatchObject({ code: "23505" });
  });
  it("searches, tags and archives in bulk", async () => as(async (tx) => {
    const ids = [await createContact(tx, o.ctx, person({ first_name: "Zeb_1" })), await createContact(tx, o.ctx, person({ first_name: "Zebx1" }))];
    expect((await listContacts(tx, o.ctx, { q: "zeb_1" })).total).toBe(1); // underscore is literal, not a wildcard
    await bulkContacts(tx, o.ctx, { ids, change: { kind: "tag", value: "VIP" } }); await bulkContacts(tx, o.ctx, { ids, change: { kind: "tag", value: "vip" } });
    const [{ id: tag }] = await tx`select id from tags where org_id = ${o.org}`;
    expect((await listContacts(tx, o.ctx, { tag })).total).toBe(2);
    await bulkContacts(tx, o.ctx, { ids, change: { kind: "archive" } });
    expect((await listContacts(tx, o.ctx, { q: "zeb" })).total).toBe(0); expect((await listContacts(tx, o.ctx, { q: "zeb", archived: "1" })).total).toBe(2);
  }));
  it("rejects circular company parents", async () => {
    const [a, b] = await as(async (tx) => { const a = await createCompany(tx, o.ctx, companyInput.parse({ name: "P" })); return [a, await createCompany(tx, o.ctx, companyInput.parse({ name: "C", parent_id: a }))]; });
    await expect(as((tx) => updateCompany(tx, o.ctx, a, companyInput.parse({ name: "P", parent_id: b })))).rejects.toThrow("already a subsidiary");
  });
});

describe("duplicates and merging", () => {
  it("suggests by phone and name but labels a name-only match as weak", async () => as(async (tx) => {
    const a = await createContact(tx, o.ctx, person({ first_name: "Dup", last_name: "One", phones: ["+1 (555) 010-0000"] })), b = await createContact(tx, o.ctx, person({ first_name: "Other", last_name: "Name", phones: ["15550100000"] })), c = await createContact(tx, o.ctx, person({ first_name: "dup", last_name: "one" }));
    const pairs = await findDuplicates(tx, o.ctx, a);
    expect(pairs.find((p) => [p.a, p.b].includes(b))).toMatchObject({ strong: true, reason: "Same phone number" }); expect(pairs.find((p) => [p.a, p.b].includes(c))).toMatchObject({ strong: false });
  }));
  it("moves everything, keeps an opt-out, and records the merge", async () => {
    const [keep, gone, d] = await as(async (tx) => {
      const keep = await createContact(tx, o.ctx, person({ first_name: "Keep", emails: ["keep@x.example"], business_ids: [o.a] })), gone = await createContact(tx, o.ctx, person({ first_name: "Gone", job_title: "CEO", city: "Leeds", emails: ["gone@x.example"], business_ids: [o.a, o.b] }));
      await tx`update contact_business_relationships set email_consent = 'opted_out' where contact_id = ${gone} and business_id = ${o.a}`; await tx`update contact_business_relationships set email_consent = 'opted_in' where contact_id = ${keep}`;
      await tx`insert into notes (org_id, contact_id, body) values (${o.org}, ${gone}, 'history')`;
      return [keep, gone, await createDeal(tx, o.ctx, deal(o, { primary_contact_id: gone }))];
    });
    await as((tx) => tx`select app.merge_contacts(${keep}, ${gone}, ${tx.json({ first_name: "duplicate", id: "duplicate" })})`);
    await as(async (tx) => {
      expect((await tx`select first_name, job_title, city, primary_email::text as e from contacts where id = ${keep}`)[0]).toEqual({ first_name: "Gone", job_title: "CEO", city: "Leeds", e: "keep@x.example" });
      expect((await tx`select email_consent from contact_business_relationships where contact_id = ${keep} and business_id = ${o.a}`)[0].email_consent).toBe("opted_out");
      expect((await tx`select 1 from contact_business_relationships where contact_id = ${keep}`).length).toBe(2); expect((await tx`select 1 from contact_emails where contact_id = ${keep}`).length).toBe(2);
      expect((await getDeal(tx, o.ctx, d))?.primary_contact_id).toBe(keep); expect((await tx`select 1 from notes where contact_id = ${keep}`).length).toBe(1);
      expect((await tx`select archived_at is not null as x, merged_into from contacts where id = ${gone}`)[0]).toEqual({ x: true, merged_into: keep });
      expect((await tx`select before->'duplicate'->>'first_name' as n from contact_merges where merged_id = ${gone}`)[0].n).toBe("Gone"); expect((await tx`select 1 from audit_logs where action = 'merge' and entity_id = ${keep}`).length).toBe(1);
    });
  });
  it("refuses a merge by someone who cannot see every business", async () => {
    const ids = await as(async (tx) => [await createContact(tx, o.ctx, person({ first_name: "M1", business_ids: [o.a] })), await createContact(tx, o.ctx, person({ first_name: "M2", business_ids: [o.a] }))]);
    const m = await addMember(o, "sales_manager", [o.a]);
    await expect(withUser(m.id, (tx) => tx`select app.merge_contacts(${ids[0]}, ${ids[1]}, '{}')`)).rejects.toMatchObject({ code: "42501" });
  });
});

describe("deals and pipeline", () => {
  it("enforces stage rules, records immutable history, and makes the contact a customer", async () => {
    const [c, d] = await as(async (tx) => { const c = await createContact(tx, o.ctx, person({ first_name: "Buyer" })); return [c, await createDeal(tx, o.ctx, deal(o, { primary_contact_id: c }))]; });
    await expect(as((tx) => move(tx, o.ctx, step(d, "Proposal")))).rejects.toThrow('Stage "Proposal" requires: value');
    await as((tx) => tx`update deals set value_minor = 5000 where id = ${d}`);
    await as((tx) => move(tx, o.ctx, step(d, "Proposal")));
    await expect(as((tx) => move(tx, o.ctx, step(d, "Lost")))).rejects.toThrow("lost reason");
    await expect(as((tx) => move(tx, o.ctx, step(d, "Won", { expected_stage_id: o.stage("New") })))).rejects.toThrow("Someone else");
    await as((tx) => move(tx, o.ctx, step(d, "Won")));
    await as(async (tx) => {
      expect(await getDeal(tx, o.ctx, d)).toMatchObject({ status: "won", project_status: "not_started" });
      expect((await tx`select to_stage from deal_stage_history where deal_id = ${d} order by id`).map((h) => h.to_stage)).toEqual(["New", "Proposal", "Won"]);
      expect((await tx`select lifecycle_stage from contacts where id = ${c}`)[0].lifecycle_stage).toBe("customer"); expect((await timeline(tx, o.ctx, { deal_id: d })).length).toBe(3);
    });
    await expect(as((tx) => tx`update deal_stage_history set to_stage = 'x' where deal_id = ${d}`)).rejects.toMatchObject({ code: "42501" });
    await expect(as((tx) => tx`delete from audit_logs`)).rejects.toMatchObject({ code: "42501" });
    await as(async (tx) => { await tx`update deals set status = 'lost' where id = ${d}`; expect((await getDeal(tx, o.ctx, d))?.status).toBe("won"); }); // status always follows the stage
  });
  it("orders cards within a column", async () => as(async (tx) => {
    const ids = []; for (const t of ["1", "2", "3"]) { const id = await createDeal(tx, o.ctx, deal(o, { title: t })); await move(tx, o.ctx, step(id, "New")); ids.push(id); }
    await move(tx, o.ctx, step(ids[2], "New", { before_id: ids[1] }));
    expect((await tx`select title from deals where id = any(${ids}) order by position`).map((r) => r.title)).toEqual(["1", "3", "2"]);
  }));
  it("creates the stage's automatic task", async () => {
    await admin`update pipeline_stages set auto_task_title = 'Send deck', auto_task_due_days = 2 where id = ${o.stage("Proposal")}`;
    await as(async (tx) => { const d = await createDeal(tx, o.ctx, deal(o, { value: "5" })); await move(tx, o.ctx, step(d, "Proposal")); expect((await tx`select title from tasks where deal_id = ${d}`)[0].title).toBe("Send deck"); });
  });
});

describe("dashboard calculations", () => {
  it("never mixes currencies, recurring value or lost deals into revenue", async () => {
    const x = await newOrg(), day = new Date().toISOString().slice(0, 10);
    const d = await withUser(x.owner, async (tx) => {
      await createDeal(tx, x.ctx, deal(x, { value: "100" })); await createDeal(tx, x.ctx, deal(x, { value: "200", stage_id: x.stage("Proposal"), recurring: "50" })); await createDeal(tx, x.ctx, deal(x, { value: "70", currency: "EUR" }));
      await createDeal(tx, x.ctx, deal(x, { value: "300", stage_id: x.stage("Won") })); await createDeal(tx, x.ctx, deal(x, { value: "500", stage_id: x.stage("Won"), business_id: x.b })); await createDeal(tx, x.ctx, deal(x, { value: "900", stage_id: x.stage("Lost"), lost_reason: "Price" }));
      return { all: await loadDashboard(tx, x.ctx, { from: day, to: day }, x.pipeline.id), onlyA: await loadDashboard(tx, { ...x.ctx, businessId: x.a }, { from: day, to: day }) };
    });
    expect(d.all.money).toEqual([{ currency: "USD", pipeline: 30000, weighted: 11000, won: 80000, avg_won: 40000 }, { currency: "EUR", pipeline: 7000, weighted: 700, won: 0, avg_won: 0 }]);
    expect(d.all.counts).toMatchObject({ open_deals: 3, won: 2, lost: 1 }); expect(d.onlyA.money[0].won).toBe(30000);
    expect(d.all.funnel.map((f) => f.reached)).toEqual([5, 3, 2]);
  });
});
