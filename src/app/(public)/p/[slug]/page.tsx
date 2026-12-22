import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Prose } from "@/components/prose";
import { CountView, PublicForm } from "@/components/public-form";
import { publicPage } from "@/server/marketing";
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const p = await publicPage((await params).slug);
  return p ? { title: { absolute: `${p.headline} | ${p.brand.name}` }, description: p.body.replace(/[#*-]/g, "").slice(0, 160), robots: { index: true, follow: true } } : { title: "Page not found" };
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const p = await publicPage((await params).slug);
  if (!p) notFound();
  return <><CountView page={p.id} />
    <header className="grid gap-2 border-t-4 pt-6" style={{ borderColor: p.brand.color }}><p className="font-medium">{p.brand.name}</p><h1 className="text-3xl font-semibold tracking-tight text-balance">{p.headline}</h1></header>
    {p.body && <Prose text={p.body} />}
    {p.form && <section className="rounded-lg border bg-card p-4 sm:p-6"><PublicForm form={p.form} page={p.id} /></section>}</>;
}
