// Development only: deletes every organization and user in the LOCAL dev database.
import postgres from "postgres";
const url = new URL(process.env.DATABASE_ADMIN_URL ?? "");
if (process.env.APP_ENV !== "development" || !["127.0.0.1", "localhost"].includes(url.hostname) || process.argv[2] !== "--yes") {
  console.error("Refusing. This only runs with APP_ENV=development against a loopback database, and needs: pnpm db:reset --yes");
  process.exit(1);
}
const sql = postgres(url.href, { max: 1, onnotice: () => {} });
await sql`truncate organizations, profiles, rate_limits cascade`;
await sql`delete from auth.users`;
await sql.end();
console.log("Local database is empty. Run pnpm db:seed for demonstration data.");
