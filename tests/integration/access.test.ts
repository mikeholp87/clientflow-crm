import { beforeAll, describe, expect, it } from "vitest";
import { rateLimit, withUser } from "@/server/db";
import { createContact, listContacts } from "@/server/crm/contacts";
import { createDeal, globalSearch, listDeals } from "@/server/crm/records";
import { addMember, admin, deal, newOrg, newUser, person, type Org } from "./helpers";

let one: Org, two: Org, contactA: string, dealA: string;
beforeAll(async () => {
  [one, two] = await Promise.all([newOrg(), newOrg()]);
  await withUser(one.owner, async (tx) => {
    contactA = await createContact(tx, one.ctx, person({ first_name: "Alpha", emails: ["alpha@one.example"], business_ids: [one.a] }));
    await createContact(tx, one.ctx, person({ first_name: "Bravo", emails: ["bravo@one.example"], business_ids: [one.b] }));
    dealA = await createDeal(tx, one.ctx, deal(one, { value: "100", primary_contact_id: contactA }));
  });
});

describe("organization isolation", () => {
  it("shows another organization nothing, in every tenant table", async () => {
    const tables = await admin<{ t: string }[]>`select c.table_name as t from information_schema.columns c join pg_tables p on p.tablename = c.table_name and p.schemaname = 'public' where c.table_schema = 'public' and c.column_name = 'org_id'`;
    expect(tables.length).toBeGreaterThan(25);
    await withUser(two.owner, async (tx) => {
      for (const { t } of tables) {
        const [{ ok }] = await tx`select has_table_privilege(current_user, ${`public.${t}`}, 'select') as ok`;
        if (ok) expect((await tx`select count(*) as n from ${tx(t)} where org_id = ${one.org}`)[0].n, t).toBe(0);
      }
    });
  });
  it("has RLS on every public table", async () => expect([...(await admin`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`)]).toEqual([]));
  it("blocks reads, writes and search by guessed id", async () => {
    await withUser(two.owner, async (tx) => {
      expect((await tx`update contacts set first_name = 'x' where id = ${contactA} returning id`).length).toBe(0);
      expect((await tx`update deals set title = 'x' where id = ${dealA} returning id`).length).toBe(0);
      expect(await globalSearch(tx, { ...two.ctx, orgId: one.org }, "alpha")).toEqual([]);
      expect((await listContacts(tx, { ...two.ctx, orgId: one.org }, {})).total).toBe(0);
    });
    await expect(withUser(two.owner, (tx) => tx`insert into contacts (org_id, first_name) values (${one.org}, 'x')`)).rejects.toMatchObject({ code: "42501" });
  });
  it("cannot link records across organizations, even as admin", async () => {
    await expect(admin`insert into notes (org_id, contact_id, body) values (${two.org}, ${contactA}, 'x')`).rejects.toMatchObject({ code: "23503" });
  });
  it("gives the bare app role and signed-out callers no data", async () => {
    await expect(admin.begin(async (tx) => { await tx`set local role crm_app`; await tx`select * from contacts`; })).rejects.toMatchObject({ code: "42501" });
    await expect(admin.begin(async (tx) => { await tx`set local role anon`; await tx`select * from contacts`; })).rejects.toMatchObject({ code: "42501" });
  });
});

describe("deleting an organization", () => {
  it("removes everything it owns, while a business with deals cannot be deleted alone", async () => {
    const o = await newOrg(); await withUser(o.owner, (tx) => createDeal(tx, o.ctx, deal(o)));
    await expect(admin.begin((tx) => tx`delete from businesses where id = ${o.a}`)).rejects.toMatchObject({ code: "23503" });
    await admin`delete from organizations where id = ${o.org}`; expect((await admin`select 1 from deals where org_id = ${o.org}`).length).toBe(0);
  });
});

describe("business permissions", () => {
  it("limits a restricted member to their business", async () => {
    const rep = await addMember(one, "sales_rep", [one.b]);
    await withUser(rep.id, async (tx) => {
      expect((await listContacts(tx, rep.ctx, {})).rows.map((r) => r.full_name)).toEqual(["Bravo"]);
      expect((await listDeals(tx, rep.ctx, {})).total).toBe(0);
      expect((await tx`select * from contact_emails where contact_id = ${contactA}`).length).toBe(0);
      expect((await tx`select * from activities where contact_id = ${contactA}`).length).toBe(0);
      expect(await globalSearch(tx, rep.ctx, "alpha")).toEqual([]);
    });
  });
  it("stops a member granting themselves access to a contact", async () => {
    const rep = await addMember(one, "sales_rep", [one.b]);
    await expect(withUser(rep.id, (tx) => tx`insert into contact_business_relationships (org_id, contact_id, business_id) values (${one.org}, ${contactA}, ${one.b})`)).rejects.toMatchObject({ code: "42501" });
    await expect(withUser(rep.id, (tx) => tx`insert into business_memberships values (${one.org}, ${one.a}, ${rep.id})`)).rejects.toMatchObject({ code: "42501" });
    await withUser(rep.id, async (tx) => expect((await tx`update memberships set role = 'admin' where user_id = ${rep.id} returning 1`).length).toBe(0));
  });
  it("lets a restricted member create and see their own contact", async () => {
    const rep = await addMember(one, "sales_rep", [one.b]);
    await withUser(rep.id, async (tx) => { const id = await createContact(tx, rep.ctx, person({ first_name: "Mine" })); expect((await tx`select business_id from contact_business_relationships where contact_id = ${id}`)[0].business_id).toBe(one.b); });
  });
  it("enforces read-only at the database", async () => {
    const ro = await addMember(one, "read_only", "all");
    await expect(withUser(ro.id, (tx) => createContact(tx, ro.ctx, person({ first_name: "No" })))).rejects.toMatchObject({ code: "42501" });
    await withUser(ro.id, async (tx) => { expect((await listContacts(tx, ro.ctx, {})).total).toBeGreaterThan(0); expect((await tx`update deals set title = 'x' returning 1`).length).toBe(0); });
  });
  it("applies changed role permissions at once, and only owners change them", async () => {
    const adm = await addMember(one, "admin", "all"), acc = await addMember(one, "accountant", "all");
    await withUser(adm.id, async (tx) => expect((await tx`delete from role_permissions where org_id = ${one.org} returning 1`).length).toBe(0));
    await withUser(one.owner, (tx) => tx`delete from role_permissions where org_id = ${one.org} and role = 'accountant' and permission = 'deals.read'`);
    await withUser(acc.id, async (tx) => expect((await listDeals(tx, acc.ctx, {})).total).toBe(0));
  });
  it("keeps administrators from becoming or removing owners", async () => {
    const adm = await addMember(one, "admin", "all"), rep = await addMember(one, "sales_rep", "all");
    await expect(withUser(adm.id, (tx) => tx`update memberships set role = 'owner' where user_id = ${rep.id}`)).rejects.toMatchObject({ code: "42501" });
    await withUser(adm.id, async (tx) => expect((await tx`delete from memberships where user_id = ${one.owner} returning 1`).length).toBe(0));
    await expect(withUser(one.owner, (tx) => tx`delete from memberships where user_id = ${one.owner}`)).rejects.toThrow("at least one owner");
  });
  it("accepts an invitation once, for the invited address only", async () => {
    const [invited, other] = [await newUser(), await newUser()];
    await withUser(one.owner, (tx) => tx`insert into invitations (org_id, email, role, business_ids, token_hash) values (${one.org}, ${`${invited}@test.example`}, 'sales_rep', ${[one.a]}, ${invited})`);
    await expect(withUser(other, (tx) => tx`select app.accept_invitation(${invited})`)).rejects.toThrow("invalid");
    await withUser(invited, (tx) => tx`select app.accept_invitation(${invited})`);
    await expect(withUser(invited, (tx) => tx`select app.accept_invitation(${invited})`)).rejects.toThrow("invalid");
    await withUser(invited, async (tx) => expect((await tx`select name from businesses`).map((b) => b.name)).toEqual(["A"]));
  });
});

describe("rate limiting", () => {
  it("allows up to the limit, blocks after it, and opens again when the window passes", async () => {
    const key = `test:${crypto.randomUUID()}`, hit = () => rateLimit(key, 3, 1);
    expect([await hit(), await hit(), await hit(), await hit()]).toEqual([true, true, true, false]);
    expect(await rateLimit(`${key}:other`, 3, 1)).toBe(true);
    await new Promise((r) => setTimeout(r, 1100));
    expect(await hit()).toBe(true);
  });
});
