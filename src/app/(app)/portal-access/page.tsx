import type { Metadata } from "next";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { PortalAccess } from "@/components/crm/service";
import { listAccess } from "@/server/service";
export const metadata: Metadata = { title: "Customer portal" };
const base = () => new URL(process.env.APP_URL ?? "http://localhost:3000").origin;
export default async function Page() { const ctx = await requireContext("portal.manage"); return <PortalAccess items={await withUser(ctx.userId, (tx) => listAccess(tx, ctx))} base={base()} />; }
