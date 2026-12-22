import "server-only";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set. Run `pnpm setup:env` for local development.");

const globalForDb = globalThis as unknown as { crmSql?: postgres.Sql<{ bigint: number }> };

export const sql =
  globalForDb.crmSql ??
  postgres(url, {
    max: 10,
    prepare: !url.includes(":6543"), // Supabase transaction pooler cannot hold prepared statements
    // Money is integer minor units, well inside Number.MAX_SAFE_INTEGER.
    types: { bigint: { to: 20, from: [20], parse: (v: string) => Number(v), serialize: (v: number) => String(v) } },
  });
if (process.env.NODE_ENV !== "production") globalForDb.crmSql = sql;

export type Tx = postgres.TransactionSql<{ bigint: number }>;

/** An API key as app.use_api_key returns it. Postgres reads it from app.key and limits every permission check to it. */
export type Key = { id: string; org: string; user: string; name: string; scopes: string[]; business: string | null };

/** Runs fn in one transaction as this user, limited to key when one is given. Every statement inside is subject to Row Level Security. */
export function withUser<T>(userId: string, fn: (tx: Tx) => Promise<T>, key?: Key): Promise<T> {
  return sql.begin(async (tx) => {
    await tx`select set_config('role', 'authenticated', true),
      set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: "authenticated" })}, true), set_config('app.key', ${key ? JSON.stringify(key) : ""}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

/** Returns false once key exceeds max hits per window. */
export async function rateLimit(key: string, max: number, windowSeconds: number): Promise<boolean> {
  return sql.begin(async (tx) => {
    await tx`select set_config('role', 'anon', true)`;
    const [r] = await tx<{ ok: boolean }[]>`select app.rate_limit(${key}, ${max}, ${windowSeconds}) as ok`;
    return r.ok;
  });
}
