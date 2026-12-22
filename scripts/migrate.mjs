// Applies supabase/migrations/*.sql in order, each in its own transaction. Refuses to run if an applied file changed.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import postgres from "postgres";

const url = process.env.DATABASE_ADMIN_URL;
if (!url) throw new Error("DATABASE_ADMIN_URL is required");
const sql = postgres(url, { max: 1, onnotice: () => {} });
try {
  await sql`create schema if not exists app`;
  await sql`create table if not exists app.schema_migrations (name text primary key, sha256 text not null, applied_at timestamptz not null default now())`;
  await sql`select pg_advisory_lock(727274)`;
  const applied = new Map((await sql`select name, sha256 from app.schema_migrations`).map((r) => [r.name, r.sha256]));
  for (const name of readdirSync("supabase/migrations").filter((f) => f.endsWith(".sql")).sort()) {
    const body = readFileSync(`supabase/migrations/${name}`, "utf8");
    const sha256 = createHash("sha256").update(body).digest("hex");
    if (applied.has(name)) {
      if (applied.get(name) !== sha256) throw new Error(`${name} changed after it was applied. Add a new migration instead.`);
      continue;
    }
    await sql.begin(async (tx) => {
      await tx.unsafe(body);
      await tx`insert into app.schema_migrations ${tx({ name, sha256 })}`;
    });
    console.log(`applied ${name}`);
  }
  console.log("database is up to date");
} finally {
  await sql.end();
}
