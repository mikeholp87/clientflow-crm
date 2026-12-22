import { readFileSync } from "node:fs";
import postgres from "postgres";
/** Repeated local runs share one address, so clear its counters. The limiter itself is covered by the integration tests. */
export default async function setup() {
  const url = /^DATABASE_ADMIN_URL=(.+)$/m.exec(readFileSync(".env.local", "utf8"))![1];
  if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Browser tests only run against a local database");
  const sql = postgres(url, { max: 1 });
  await sql`delete from rate_limits where key ~ ':ip:(::1|127\\.0\\.0\\.1|::ffff:127\\.0\\.0\\.1|unknown)$'`;
  await sql.end();
}
