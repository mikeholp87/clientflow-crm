import type { Metadata } from "next";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { Knowledge } from "@/components/crm/service";
import { listArticles, productOptions } from "@/server/service";
export const metadata: Metadata = { title: "Knowledge base" };
const base = () => new URL(process.env.APP_URL ?? "http://localhost:3000").origin;
export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const [ctx, p] = [await requireContext("knowledge.read"), await searchParams], q = (p.q ?? "").trim().slice(0, 200);
  return <Knowledge {...await withUser(ctx.userId, async (tx) => ({ items: await listArticles(tx, ctx, { q }), products: await productOptions(tx, ctx), live: (await tx`select distinct business_id as id from knowledge_articles where org_id = ${ctx.orgId} and status = 'published' and visibility = 'public'`).map((r) => r.id as string) }))} q={q} base={base()} />;
}
