import { createWorker } from "@/server/jobs";
import { sql } from "@/server/db";

async function main() {
  const url = process.env.DATABASE_ADMIN_URL;
  if (!url) throw new Error("DATABASE_ADMIN_URL is required for the worker");
  const worker = createWorker(url);
  let stopping = false;
  for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { stopping = true; });

  console.log("worker started");
  let beat = 0;
  while (!stopping) {
    try {
      if (Date.now() - beat > 15_000) { await worker.heartbeat(); await worker.schedule(process.env.APP_ENV === "development" ? 15 : 120); beat = Date.now(); }
      if (await worker.runOne()) continue;
    } catch (e) {
      console.error("worker loop error:", e instanceof Error ? e.message : e);
    }
    // ponytail: 1s polling; switch to LISTEN/NOTIFY if queue latency ever matters
    await new Promise((r) => setTimeout(r, 1000));
  }
  await Promise.all([worker.close(), sql.end()]);
}
void main().catch((e) => { console.error(e); process.exit(1); });
