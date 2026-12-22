// Writes .env for docker compose with fresh secrets. Usage: node deploy/setup.mjs https://crm.example.com https://auth.example.com
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
const [app = "http://localhost:3000", auth = "http://localhost:8000"] = process.argv.slice(2);
if (existsSync(".env")) { console.error(".env already exists; leaving it untouched."); process.exit(1); }
const hex = () => randomBytes(24).toString("hex"), secret = randomBytes(32).toString("hex"), b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const jwt = (role) => { const b = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ role, iss: "supabase", exp: 2524608000 })}`; return `${b}.${createHmac("sha256", secret).update(b).digest("base64url")}`; };
writeFileSync(".env", Object.entries({ APP_URL: app, AUTH_PUBLIC_URL: auth, POSTGRES_PASSWORD: hex(), APP_DB_PASSWORD: hex(), AUTH_DB_PASSWORD: hex(), JWT_SECRET: secret, ANON_KEY: jwt("anon"), SERVICE_ROLE_KEY: jwt("service_role"), ENCRYPTION_KEY: randomBytes(32).toString("base64"), SMTP_HOST: "", SMTP_PORT: "587", SMTP_USER: "", SMTP_PASS: "", SMTP_FROM: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "" }).map(([k, v]) => `${k}=${v}`).join("\n") + "\n", { mode: 0o600 });
console.log("Created .env. Fill in the SMTP_ values: sign-up needs confirmation emails. Then run: docker compose up -d --build");
