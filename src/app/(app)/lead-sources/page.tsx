import type { Metadata } from "next";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { Sources } from "@/components/crm/marketing";
import { listSources } from "@/server/marketing";
export const metadata: Metadata = { title: "Lead sources" };
export default async function Page() { const ctx = await requireContext("contacts.read"); return <Sources {...await withUser(ctx.userId, (tx) => listSources(tx, ctx))} />; }
