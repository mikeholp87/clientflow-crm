import type { Metadata } from "next";
import { Templates } from "@/components/crm/comms";
import { mailboxesAndTemplates } from "@/server/comms/email";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
export const metadata: Metadata = { title: "Email templates" };
export default async function Page() { const ctx = await requireContext("email.read"); return <Templates items={(await withUser(ctx.userId, (tx) => mailboxesAndTemplates(tx, ctx))).templates} />; }
