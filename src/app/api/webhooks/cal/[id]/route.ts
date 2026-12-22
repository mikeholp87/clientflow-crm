import { NextResponse } from "next/server";
import { receiveCal } from "@/server/comms/booking";
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (Number(req.headers.get("content-length") ?? 0) > 200_000) return NextResponse.json({ result: "too large" }, { status: 413 });
  try {
    const [status, result] = await receiveCal((await params).id, await req.text(), req.headers.get("x-cal-signature-256"));
    return NextResponse.json({ result }, { status });
  } catch (e) { console.error("cal webhook failed:", e instanceof Error ? e.message : e); return NextResponse.json({ result: "error" }, { status: 500 }); }
}
