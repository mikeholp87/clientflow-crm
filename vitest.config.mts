import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const alias = { "@": fileURLToPath(new URL("./src", import.meta.url)), "server-only": fileURLToPath(new URL("./tests/empty.ts", import.meta.url)) };
const port = process.env.DEV_PG_PORT ?? "54329";
export default defineConfig({
  test: {
    projects: [
      { resolve: { alias }, test: { name: "unit", include: ["tests/unit/**/*.test.{ts,tsx}"] } },
      // Runs against a real Postgres database rebuilt by scripts/test-db.sh. Each file creates its own organizations, so files run in parallel.
      { resolve: { alias }, test: { name: "integration", include: ["tests/integration/**/*.test.ts"], testTimeout: 20_000, env: { APP_ENV: "development", ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
        DATABASE_URL: `postgres://crm_app:dev@127.0.0.1:${port}/crm_test`, DATABASE_ADMIN_URL: `postgres://postgres@127.0.0.1:${port}/crm_test` } } },
    ],
  },
});
