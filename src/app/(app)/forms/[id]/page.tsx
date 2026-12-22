import type { Metadata } from "next";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { notFound } from "next/navigation";
import { FormPage } from "@/components/crm/marketing";
import { isUuid, listForms, listSubmissions } from "@/server/marketing";
export const metadata: Metadata = { title: "Form" };
const base = () => new URL(process.env.APP_URL ?? "http://localhost:3000").origin;
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await requireContext("marketing.read"), await params];
  if (!isUuid(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => { const [form] = await listForms(tx, ctx, id); return form && { form, submissions: await listSubmissions(tx, id) }; });
  if (!d) notFound();
  return <FormPage {...d} base={base()} />;
}
