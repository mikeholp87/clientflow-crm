// Writes .env.local with fresh local-only secrets. Never overwrites an existing file.
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";

if (existsSync(".env.local")) {
  console.log(".env.local already exists; leaving it untouched.");
  process.exit(0);
}
const secret = randomBytes(32).toString("hex");
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const jwt = (role) => {
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ role, iss: "supabase", exp: 2524608000 })}`;
  return `${body}.${createHmac("sha256", secret).update(body).digest("base64url")}`;
};
writeFileSync(
  ".env.local",
  `APP_ENV=development
APP_URL=http://localhost:3000
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54331
NEXT_PUBLIC_SUPABASE_ANON_KEY=${jwt("anon")}
SUPABASE_SERVICE_ROLE_KEY=${jwt("service_role")}
SUPABASE_JWT_SECRET=${secret}
DATABASE_URL=postgres://crm_app:dev@127.0.0.1:54329/postgres
DATABASE_ADMIN_URL=postgres://postgres@127.0.0.1:54329/postgres
ENCRYPTION_KEY=${randomBytes(32).toString("base64")}
`,
  { mode: 0o600 },
);
console.log("Created .env.local");
