import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withUser, type Tx } from "@/server/db";
import { seal } from "@/server/crypto";
import { chat, cited, decide, PROPOSE, READ, type AgentCall, type Turn } from "@/server/automation/assistant";
import { createContact } from "@/server/crm/contacts";
import { createDeal } from "@/server/crm/records";
import { addMember, admin, deal, newOrg, person, type Org } from "./helpers";

let o: Org, rival: Org, dealId: string, contactId: string;
const as = <T,>(fn: (tx: Tx) => Promise<T>, u = o.owner) => withUser(u, fn), user = (u = o.owner) => <T,>(fn: (tx: Tx) => Promise<T>) => withUser(u, fn);
const every = [...new Set([...Object.values(READ), ...Object.values(PROPOSE)].map((t) => t.needs))];
const ctx = (org: Org, permissions = every) => ({ ...org.ctx, permissions });
const say = (text: string): Turn => ({ stop_reason: "end_turn", model: "claude-opus-5-6", usage: { input_tokens: 1000, output_tokens: 100 }, content: [{ type: "text", text, citations: null }] as never });
const use = (...calls: [string, unknown][]): Turn => ({ stop_reason: "tool_use", model: "claude-opus-5-6", usage: { input_tokens: 1000, output_tokens: 100 }, content: calls.map(([name, input], k) => ({ type: "tool_use", id: `t${k}`, name, input })) as never });
/** Plays back fixed turns and keeps what the model was sent. */
function script(...turns: (Turn | ((r: Parameters<AgentCall>[0]) => Turn))[]) { const seen: Parameters<AgentCall>[0][] = []; const call: AgentCall = async (r) => { seen.push(structuredClone(r)); const t = turns[seen.length - 1]; return typeof t === "function" ? t(r) : t; }; return { call, seen }; }
const results = (r: Parameters<AgentCall>[0]) => (r.messages.at(-1)!.content as { content: string; is_error?: boolean }[]);

beforeAll(async () => {
  process.env.ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64"); o = await newOrg(); rival = await newOrg();
  await as(async (tx) => { await tx`insert into ai_settings (org_id, enabled) values (${o.org}, true)`; const [{ id }] = await tx`insert into integrations (org_id, provider) values (${o.org}, 'anthropic') returning id`; await tx`select app.set_integration_secret(${id}, ${seal("k", id)})`; });
  contactId = await as((tx) => createContact(tx, o.ctx, person({ first_name: "Ana", emails: ["ana@client.example"], business_ids: [o.a] })));
  dealId = await as((tx) => createDeal(tx, o.ctx, deal(o, { title: "Acme site", value: "1200", primary_contact_id: contactId })));
});
afterAll(async () => { await admin.end(); });

describe("assistant", () => {
  it("has working read tools that return only what the person may see", async () => {
    const day = { from: "2026-01-01", to: "2030-01-01" }, input: Record<string, unknown> = { search: { query: "Acme" }, get_record: { type: "deal", id: dealId }, get_revenue: day, sales_activity: day, lead_sources: day, list_meetings: day };
    for (const [name, t] of Object.entries(READ)) {
      const i = t.schema.parse(input[name] ?? {}) as never, mine = JSON.stringify(await as((tx) => t.run(tx, ctx(o), i)));
      if (["search", "get_record", "list_deals"].includes(name)) expect(mine, name).toContain(`/deals/${dealId}`);
      const theirs = await withUser(rival.owner, (tx) => t.run(tx, ctx(o), i)).then(JSON.stringify, (e: Error) => e.message); expect(theirs, name).not.toContain("Acme"); expect(theirs, name).not.toContain("Ana");
    }
    expect(JSON.stringify(await as((tx) => READ.list_deals.run(tx, ctx(o), READ.list_deals.schema.parse({}) as never)))).toContain("$1,200");
  });
  it("answers from tool results, links only to records it saw, and records usage", async () => {
    const s = script(use(["list_deals", {}]), say(`See [Acme site](/deals/${dealId}) and [this](/deals/00000000-0000-4000-8000-000000000000) or [evil](https://evil.example).`));
    const c = await chat(user(), ctx(o), { conversation_id: null, text: "Best deal?", about: null }, s.call); expect(s.seen[0].system).toContain("untrusted"); expect(results(s.seen[1])[0].content).toContain("Acme site");
    const [, m] = await admin`select role, refs, tools from ai_messages where conversation_id = ${c} order by created_at`; expect(m).toMatchObject({ role: "assistant", refs: [{ href: `/deals/${dealId}`, label: "Acme site" }], tools: ["list_deals"] });
    expect(await admin`select cost_micros::int as c, outcome from ai_usage where org_id = ${o.org} and feature = 'assistant'`).toEqual([{ c: 6000, outcome: "ok" }, { c: 6000, outcome: "ok" }]);
    const next = script(say("Yes.")); await chat(user(), ctx(o), { conversation_id: c, text: "Sure?", about: { type: "deal", id: dealId } }, next.call); expect(next.seen[0].messages.map((x) => x.role)).toEqual(["user", "assistant", "user"]); expect(next.seen[0].system).toContain("Acme site");
    expect(cited("[a](//evil.example)", new Set(["/deals/1"]))).toEqual([]);
  });
  it("only prepares changes, and carries each one out once after a person confirms", async () => {
    const s = script(use(["propose_task", { title: "Call Ana", deal_id: dealId }], ["propose_deal_move", { deal_id: dealId, stage_id: o.stage("Proposal") }], ["propose_task", { title: "x", deal_id: rival.org }], ["drop_tables", {}], ["get_record", { type: "deal", id: "nonsense" }]), say("Ready."));
    const c = await chat(user(), ctx(o), { conversation_id: null, text: "Plan it", about: null }, s.call); expect(results(s.seen[1]).map((r) => !!r.is_error)).toEqual([false, false, true, true, true]);
    expect(await admin`select 1 from tasks where org_id = ${o.org}`).toHaveLength(0); const list = await admin`select id, kind, summary from ai_actions where conversation_id = ${c} order by created_at`; expect(list.map((a) => a.summary)).toEqual(["Call Ana (Acme site)", "Move Acme site to Proposal"]);
    const twice = await Promise.allSettled([decide(user(), ctx(o), list[0].id, true), decide(user(), ctx(o), list[0].id, true)]); expect(twice.filter((x) => x.status === "fulfilled")).toHaveLength(1); expect(await admin`select 1 from tasks where org_id = ${o.org}`).toHaveLength(1);
    await decide(user(), ctx(o), list[1].id, false); expect((await admin`select stage_id from deals where id = ${dealId}`)[0].stage_id).toBe(o.stage("New")); await expect(decide(user(), ctx(o), list[1].id, true)).rejects.toThrow("already decided");
    expect(await admin`select 1 from audit_logs where org_id = ${o.org} and entity_type = 'ai_actions'`).not.toHaveLength(0);
  });
  it("offers fewer tools to people with fewer rights, and keeps conversations private", async () => {
    const m = await addMember(o, "admin", "all"), s = script(use(["get_revenue", { from: "2026-01-01", to: "2026-02-01" }]), say("I cannot see revenue."));
    const c = await chat(user(m.id), ctx(o, ["contacts.read"]), { conversation_id: null, text: "Revenue?", about: null }, s.call); expect(s.seen[0].tools.map((t) => t.name).sort()).toEqual(["get_record", "list_leads", "search"]); expect(results(s.seen[1])[0]).toMatchObject({ is_error: true, content: "Unknown tool." });
    expect(await as((tx) => tx`select 1 from ai_messages where conversation_id = ${c}`)).toHaveLength(0); await expect(chat(user(), ctx(o), { conversation_id: c, text: "hi", about: null }, script(say("x")).call)).rejects.toThrow("not found");
  });
  it("stores nothing when the answer fails, and stops when AI is off", async () => {
    const n = async () => (await admin`select count(*)::int as n from ai_conversations where org_id = ${o.org}`)[0].n, before = await n(), ask = (call: AgentCall) => chat(user(), ctx(o), { conversation_id: null, text: "hi", about: null }, call);
    await expect(ask(script({ ...say("part"), stop_reason: "max_tokens" }).call)).rejects.toThrow("incomplete"); await expect(ask(script({ ...say(""), stop_reason: "refusal" }).call)).rejects.toThrow("declined"); await expect(ask(async () => use(["list_deals", {}]))).rejects.toThrow("too many steps"); await expect(ask(async () => { throw new Error("boom"); })).rejects.toThrow("could not be read");
    expect(await n()).toBe(before); await as((tx) => tx`update ai_settings set enabled = false where org_id = ${o.org}`); await expect(ask(script(say("x")).call)).rejects.toThrow("turned off");
  });
});
