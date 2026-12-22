import { defineConfig } from "@playwright/test";

// Needs `pnpm services` and `pnpm build`. Runs the production build and the real worker against the local dev database.
export default defineConfig({
  testDir: "tests/e2e", fullyParallel: true, workers: 3, timeout: 60_000, reporter: "list",
  globalSetup: "./tests/e2e/setup.ts", globalTeardown: "./tests/e2e/teardown.ts",
  use: { channel: process.env.CI ? undefined : "chrome", baseURL: "http://localhost:3000", actionTimeout: 10_000, trace: "retain-on-failure", screenshot: "only-on-failure" },
  webServer: [
    { command: "pnpm start", url: "http://localhost:3000/login", reuseExistingServer: false },
    { command: "node --env-file=.env.local dist/worker.cjs", wait: { stdout: /worker started/ } },
  ],
});
