import type { Metadata } from "next";
import { Meetings } from "@/components/crm/comms";
import { listMeetings } from "@/server/comms/meetings";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Meetings" };
export default async function Page({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const [ctx, p] = [await requireContext("tasks.read"), await searchParams], past = p.view === "past", now = new Date(), year = 365 * 864e5;
  const items = await withUser(ctx.userId, (tx) => (past ? listMeetings(tx, ctx, new Date(now.getTime() - year), now) : listMeetings(tx, ctx, new Date(now.getTime() - 36e5), new Date(now.getTime() + year))));
  return <Meetings items={past ? [...items].reverse() : [...items]} past={past} />;
}
