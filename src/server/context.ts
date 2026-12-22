import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { loadContext, type Business, type Context } from "./access";
import { withUser, type Tx } from "./db";
import { supabaseServer } from "./supabase";

export { loadContext, type Business, type Context };

export const getUser = cache(async () => {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getClaims();
  return data?.claims ? { id: data.claims.sub, email: data.claims.email ?? "", aal: data.claims.aal } : null;
});

/** The signed-in person, once any second factor they set up has been given. */
export const getVerifiedUser = cache(async () => {
  const user = await getUser();
  if (user && user.aal !== "aal2") {
    const enrolled = await withUser(user.id, async (tx) => (await tx`select app.mfa_enrolled() as yes`)[0].yes);
    if (enrolled) redirect("/auth/mfa");
  }
  return user;
});

export const getContext = cache(async (): Promise<Context | null> => {
  const user = await getVerifiedUser();
  if (!user) return null;
  const store = await cookies();
  return loadContext(user.id, store.get("crm_org")?.value, store.get("crm_business")?.value);
});

export async function requireContext(permission?: string): Promise<Context> {
  const ctx = await getContext();
  if (!ctx) {
    const user = await getUser();
    if (!user) redirect("/login");
    // Customers have an account but no workspace. Their place is the portal, not setting up a workspace of their own.
    redirect((await withUser(user.id, async (tx) => (await tx`select jsonb_array_length(app.my_portals()) as n`)[0].n)) ? "/portal" : "/onboarding");
  }
  if (permission && !ctx.permissions.includes(permission)) redirect("/forbidden");
  return ctx;
}

/** Transaction as the current user, for Server Components. */
export async function query<T>(ctx: Context, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return withUser(ctx.userId, fn);
}
