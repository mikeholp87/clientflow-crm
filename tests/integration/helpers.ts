import postgres from "postgres";
import { withUser } from "@/server/db";
import type { Scope } from "@/server/crm/contacts";
import { listPipelines } from "@/server/crm/records";
import { contactInput, dealInput } from "@/lib/schemas";

export const admin = postgres(process.env.DATABASE_ADMIN_URL!, { max: 2, onnotice: () => {} });
export async function newUser(): Promise<string> {
  const id = crypto.randomUUID();
  await admin`insert into auth.users (id, email, raw_user_meta_data) values (${id}, ${`${id}@test.example`}, '{"full_name":"Test User"}')`;
  // The dump excludes the trigger's data path when it is missing, so make sure the profile exists either way.
  await admin`insert into profiles (id, email, full_name) values (${id}, ${`${id}@test.example`}, 'Test User') on conflict do nothing`;
  return id;
}
/** An organization with two businesses and one pipeline: New, Proposal (needs value), Won, Lost. */
export async function newOrg(userId?: string) {
  const owner = userId ?? (await newUser());
  return withUser(owner, async (tx) => {
    const [{ org }] = await tx`select app.create_organization('Org') as org`;
    await tx`insert into businesses (org_id, name, slug) values (${org}, 'A', 'a'), (${org}, 'B', 'b')`;
    const [{ id: pipe }] = await tx`insert into pipelines (org_id, name) values (${org}, 'Sales') returning id`;
    await tx`insert into pipeline_stages ${tx([
      { name: "New", kind: "open", probability: 10, position: 0, required_fields: [] as string[] }, { name: "Proposal", kind: "open", probability: 50, position: 1, required_fields: ["value"] },
      { name: "Won", kind: "won", probability: 100, position: 2, required_fields: [] }, { name: "Lost", kind: "lost", probability: 0, position: 3, required_fields: [] }].map((s) => ({ ...s, org_id: org, pipeline_id: pipe })))}`;
    const businesses = [...(await tx`select * from businesses where org_id = ${org} order by name`)] as unknown as Scope["businesses"];
    const ctx: Scope = { orgId: org, userId: owner, timezone: "UTC", businessId: null, businesses };
    const pipeline = (await listPipelines(tx, org))[0];
    return { ctx, org: org as string, owner, a: businesses[0].id, b: businesses[1].id, pipeline, stage: (n: string) => pipeline.stages.find((s) => s.name === n)!.id };
  });
}
export type Org = Awaited<ReturnType<typeof newOrg>>;
export async function addMember(o: Org, role: string, businesses: string[] | "all"): Promise<{ ctx: Scope; id: string }> {
  const id = await newUser();
  await admin`insert into memberships (org_id, user_id, role, all_businesses) values (${o.org}, ${id}, ${role}, ${businesses === "all"})`;
  if (businesses !== "all") for (const b of businesses) await admin`insert into business_memberships values (${o.org}, ${b}, ${id})`;
  return { id, ctx: { ...o.ctx, userId: id, businesses: o.ctx.businesses.filter((b) => businesses === "all" || businesses.includes(b.id)) } };
}
export const person = (o: Record<string, unknown>) => contactInput.parse({ first_name: "", last_name: "", ...o });
export const deal = (o: Org, x: Record<string, unknown> = {}) => dealInput.parse({ title: "Deal", business_id: o.a, pipeline_id: o.pipeline.id, stage_id: o.stage("New"), currency: "USD", ...x });
