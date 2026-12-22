import { readFileSync } from "node:fs";
import postgres from "postgres";
/** Removes only the users and organizations these tests created. */
export default async function teardown() {
  const url = /^DATABASE_ADMIN_URL=(.+)$/m.exec(readFileSync(".env.local", "utf8"))![1];
  if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) return;
  const sql = postgres(url, { max: 1 });
  await sql`delete from organizations where id in (select m.org_id from memberships m join profiles p on p.id = m.user_id where p.email like 'e2e-%@test.example')`;
  await sql`delete from auth.users where email like 'e2e-%@test.example'`;
  await sql.end();
}
