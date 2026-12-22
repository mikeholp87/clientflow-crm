import "server-only";
import { withUser, type Key } from "./db";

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

/** Loads what this person may do. With a key, the database already narrows permissions and businesses to the key's limits. Free of next/*, so the worker can use it. */
export async function loadContext(userId: string, orgPref?: string, bizPref?: string, key?: Key): Promise<Context | null> {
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
  }, key);
}
