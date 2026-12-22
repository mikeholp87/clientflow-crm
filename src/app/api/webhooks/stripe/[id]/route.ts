import { NextResponse } from "next/server";
import { receiveStripe } from "@/server/sales/stripe";
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (Number(req.headers.get("content-length") ?? 0) > 1_000_000) return NextResponse.json({ result: "too large" }, { status: 413 });
  try {
    const [status, result] = await receiveStripe((await params).id, await req.text(), req.headers.get("stripe-signature"));
    return NextResponse.json({ result }, { status });
  } catch (e) { console.error("stripe webhook failed:", e instanceof Error ? e.message : e); return NextResponse.json({ result: "error" }, { status: 500 }); } // Stripe retries
}
