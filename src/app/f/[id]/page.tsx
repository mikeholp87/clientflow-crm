import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PublicForm } from "@/components/public-form";
import { publicForm } from "@/server/marketing";
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> { return { title: { absolute: (await publicForm((await params).id))?.title || "Form" } }; }
/** Works as a page of its own and inside other websites' pages. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const form = await publicForm((await params).id);
  if (!form) notFound();
  return <main className="mx-auto max-w-xl p-1 sm:p-2"><PublicForm form={form} /></main>;
}
