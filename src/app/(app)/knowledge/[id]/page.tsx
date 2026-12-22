import type { Metadata } from "next";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { notFound } from "next/navigation";
import { ArticlePage } from "@/components/crm/service";
import { isUuid } from "@/server/marketing";
import { listArticles, productOptions } from "@/server/service";
export const metadata: Metadata = { title: "Article" };
const base = () => new URL(process.env.APP_URL ?? "http://localhost:3000").origin;
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("knowledge.read"), await params];
  if (!isUuid(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => ({ a: (await listArticles(tx, ctx, { id }))[0], products: await productOptions(tx, ctx) }));
  if (!d.a) notFound();
  return <ArticlePage {...d} base={base()} />;
}
