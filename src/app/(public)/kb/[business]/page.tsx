import type { Metadata } from "next";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { publicArticles } from "@/server/service";
type P = { params: Promise<{ business: string }>; searchParams: Promise<{ q?: string | string[] }> };
export async function generateMetadata({ params }: P): Promise<Metadata> { const d = await publicArticles((await params).business, ""); return { title: { absolute: d ? `${d.brand.name} help` : "Help" }, robots: { index: true, follow: true } }; }
export default async function Page({ params, searchParams }: P) {
  const [{ business }, s] = [await params, await searchParams], q = typeof s.q === "string" ? s.q : "", d = await publicArticles(business, q);
  if (!d) notFound();
  const groups = Map.groupBy(d.articles, (a) => (q ? "Results" : a.category || "General"));
  return <><header className="grid gap-1 border-t-4 pt-6" style={{ borderColor: d.brand.color }}><p className="font-medium">{d.brand.name}</p><h1 className="text-2xl font-semibold tracking-tight">Help articles</h1></header>
    <form className="flex gap-2" role="search"><Input type="search" name="q" defaultValue={q} maxLength={200} aria-label="Search articles" placeholder="Search articles" /><Button type="submit">Search</Button></form>
    {d.articles.length === 0 && <p className="text-sm text-muted-foreground">No articles match that search. Try fewer or different words.</p>}
    {[...groups].map(([g, list]) => <section key={g}><h2 className="mb-2 font-medium">{g}</h2><ul className="divide-y rounded-lg border bg-card">{list.map((a) => <li key={a.id}><Link href={`/kb/${business}/${a.id}`} className="block px-4 py-3 hover:bg-muted/50"><span className="font-medium">{a.title}</span><span className="line-clamp-1 text-sm text-muted-foreground">{a.excerpt.replace(/[#*]/g, "")}</span></Link></li>)}</ul></section>)}</>;
}
