import { NextResponse, type NextRequest } from "next/server";
import { getContext } from "@/server/context";
import { withUser } from "@/server/db";
import { globalSearch } from "@/server/crm/records";

export async function GET(req: NextRequest) {
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return NextResponse.json([]);
  const kinds = req.nextUrl.searchParams.get("kinds")?.split(",");
  return NextResponse.json(await withUser(ctx.userId, (tx) => globalSearch(tx, ctx, q, kinds)));
}
