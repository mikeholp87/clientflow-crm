import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { logout } from "@/app/actions/auth";
import Link from "@/components/link";
import { getVerifiedUser } from "@/server/context";
export const metadata: Metadata = { title: { absolute: "Customer portal" } };
export default async function Layout({ children }: { children: React.ReactNode }) {
  const user = await getVerifiedUser();
  if (!user) redirect("/login?next=/portal");
  return <div className="mx-auto grid max-w-4xl grid-cols-1 gap-6 px-4 py-6"><header className="flex flex-wrap items-center gap-3 text-sm"><Link className="font-semibold" href="/portal">Customer portal</Link><span className="ml-auto truncate text-muted-foreground">{user.email}</span><form action={logout}><button className="text-primary hover:underline">Sign out</button></form></header><main className="grid grid-cols-1 gap-6">{children}</main></div>;
}
