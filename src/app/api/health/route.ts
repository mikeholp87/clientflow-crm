import { NextResponse } from "next/server";
import { sql } from "@/server/db";

export const dynamic = "force-dynamic";
export async function GET() {
  const started = Date.now();
  try {
    const [r] = await sql`select app.worker_alive() as worker`;
    return NextResponse.json({ status: "ok", database: "ok", worker: r.worker ? "ok" : "not running", ms: Date.now() - started });
  } catch {
    return NextResponse.json({ status: "error", database: "unreachable" }, { status: 503 });
  }
}
