import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { withUser, type Tx } from "./db";
import { supabaseServer } from "./supabase";

export type Business = {
  id: string; name: string; slug: string; color: string; currency: string; timezone: string; stalled_after_days: number;
};
export type Context = {
  userId: string; email: string; fullName: string; timezone: string;
  orgId: string; orgName: string; isDemo: boolean; role: string;
  permissions: string[];
  businesses: Business[];
  /** null = every business this user may see */
  businessId: string | null;
  orgWide: boolean;
};

export const getUser = cache(async () => {
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getClaims();
  return data?.claims ? { id: data.claims.sub, email: data.claims.email ?? "", aal: data.claims.aal } : null;
});

export async function loadContext(userId: string, orgPref?: string, bizPref?: string): Promise<Context | null> {
  return withUser(userId, async (tx) => {
    const [m] = await tx`
      select o.id as org_id, o.name as org_name, o.is_demo, m.role, (m.all_businesses or m.role = 'owner') as org_wide,
             p.email, p.full_name, p.timezone,
             array(select key from permissions where app.has_permission(o.id, key)) as permissions
      from memberships m join organizations o on o.id = m.org_id join profiles p on p.id = m.user_id
      where m.user_id = ${userId}
      order by (o.id::text = ${orgPref ?? ""}) desc, m.created_at limit 1`;
    if (!m) return null;
    const businesses = await tx<Business[]>`
      select id, name, slug, color, currency, timezone, stalled_after_days from businesses
      where org_id = ${m.org_id} and archived_at is null order by created_at, name`;
    return {
      userId, email: m.email, fullName: m.full_name, timezone: m.timezone,
      orgId: m.org_id, orgName: m.org_name, isDemo: m.is_demo, role: m.role, orgWide: m.org_wide,
      permissions: m.permissions, businesses: [...businesses],
      businessId: businesses.find((b) => b.id === bizPref)?.id ?? null,
    };
  });
}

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
