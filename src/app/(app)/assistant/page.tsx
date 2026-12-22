import type { Metadata } from "next";
import { Assistant, type ChatAction, type ChatMessage } from "@/components/crm/automation";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { services } from "@/server/revenue/state";
export const metadata: Metadata = { title: "Assistant" };
export const maxDuration = 300;
const KIND = { contacts: "contact", companies: "company", deals: "deal" } as const;
export default async function Page({ searchParams }: { searchParams: Promise<{ c?: string; from?: string }> }) {
  const [ctx, p] = [await requireContext("ai.use"), await searchParams], from = /^\/(contacts|companies|deals)\/([0-9a-f-]{36})$/.exec(p.from ?? ""), c = /^[0-9a-f-]{36}$/i.test(p.c ?? "") ? p.c! : null;
  const d = await withUser(ctx.userId, async (tx) => {
    const type = from ? KIND[from[1] as keyof typeof KIND] : null, id = from?.[2] ?? null;
    const [r] = !type ? [] : type === "deal" ? await tx`select title as name from deals where id = ${id} and org_id = ${ctx.orgId}` : type === "company" ? await tx`select name from companies where id = ${id} and org_id = ${ctx.orgId}` : await tx`select coalesce(nullif(full_name,''), primary_email::text) as name from contacts where id = ${id} and org_id = ${ctx.orgId}`;
    const conversations = [...(await tx<{ id: string; title: string }[]>`select id, title from ai_conversations where org_id = ${ctx.orgId} order by updated_at desc limit 50`)], [own] = c ? await tx`select id from ai_conversations where id = ${c} and org_id = ${ctx.orgId}` : [];
    return { on: (await services(tx, ctx)).ai, conversations, current: own ? c : null, about: r && type && id ? { type, id, name: r.name as string } : null,
      messages: own ? [...(await tx<ChatMessage[]>`select id, role, body, refs, created_at from ai_messages where conversation_id = ${c} order by created_at limit 500`)] : [], actions: own ? [...(await tx<ChatAction[]>`select id, kind, summary, status, href from ai_actions where conversation_id = ${c} order by created_at`)] : [] };
  });
  return <Assistant key={d.current ?? "new"} {...d} />;
}
