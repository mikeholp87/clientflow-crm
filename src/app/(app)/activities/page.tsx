import type { Metadata } from "next";
import Link from "@/components/link";
import { Timeline } from "@/components/crm/record-page";
import { Page } from "@/components/crm/ui";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { timeline } from "@/server/crm/records";

export const metadata: Metadata = { title: "Activities" };
export default async function Activities({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const [ctx, p] = [await requireContext("tasks.read"), await searchParams];
  const page = Math.max(1, Math.min(1000, Number(p.page) || 1));
  const items = await withUser(ctx.userId, (tx) => timeline(tx, ctx, {}, 51, (page - 1) * 50));
  return <Page title="Activities"><Timeline items={items.slice(0, 50)} link={{}} readOnly /><div className="flex justify-end gap-4 text-sm">{page > 1 && <Link className="text-primary hover:underline" href={`?page=${page - 1}`}>Newer</Link>}{items.length > 50 && <Link className="text-primary hover:underline" href={`?page=${page + 1}`}>Older</Link>}</div></Page>;
}
