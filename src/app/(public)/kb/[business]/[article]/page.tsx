import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { Prose } from "@/components/prose";
import { date } from "@/lib/format";
import { publicArticle } from "@/server/service";
type P = { params: Promise<{ business: string; article: string }> };
export async function generateMetadata({ params }: P): Promise<Metadata> { const a = await publicArticle((await params).article); return a ? { title: { absolute: `${a.title} | ${a.brand.name}` }, robots: { index: true, follow: true } } : { title: "Article not found" }; }
export default async function Page({ params }: P) {
  const { business, article } = await params, a = await publicArticle(article);
  if (!a || a.brand.id !== business) notFound();
  return <article className="grid grid-cols-1 gap-5"><header className="grid gap-1 border-t-4 pt-6" style={{ borderColor: a.brand.color }}><Link className="text-sm text-primary hover:underline" href={`/kb/${business}`}>{a.brand.name} help</Link><h1 className="text-2xl font-semibold tracking-tight text-balance">{a.title}</h1><p className="text-sm text-muted-foreground">{a.product && `${a.product}. `}Updated {date(a.updated_at, "UTC")}</p></header><Prose text={a.body} /></article>;
}
