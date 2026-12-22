import type { Metadata } from "next";
import { Inbox } from "@/components/crm/comms";
import { listThreads, mailboxesAndTemplates, threadMessages } from "@/server/comms/email";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Unified inbox" };
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string; thread?: string }> }) {
  const [ctx, p] = [await requireContext("email.read"), await searchParams], view = ["drafts", "scheduled", "all", "closed"].includes(p.view ?? "") ? p.view! : "inbox";
  const d = await withUser(ctx.userId, async (tx) => {
    const threads = await listThreads(tx, ctx, { view });
    const thread = p.thread ? (threads.find((t) => t.id === p.thread) ?? (await listThreads(tx, { ...ctx, businessId: null }, { view: "all", id: p.thread }))[0] ?? null) : null;
    return { threads: [...threads], thread, messages: thread ? [...(await threadMessages(tx, thread.id))] : [], ...(await mailboxesAndTemplates(tx, ctx)) };
  });
  return <Inbox key={d.thread?.id} view={view} {...d} />;
}
