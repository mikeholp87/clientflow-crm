import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { GOOGLE_SCOPES, googleConfigured } from "@/server/comms/providers";
import { getContext } from "@/server/context";
export async function GET(req: NextRequest) {
  const ctx = await getContext(), business = req.nextUrl.searchParams.get("business") ?? "";
  if (!ctx?.permissions.includes("email.write") || !ctx.businesses.some((b) => b.id === business)) return NextResponse.json({ error: "Not permitted" }, { status: 403 });
  if (!googleConfigured()) return NextResponse.json({ error: "Google is not configured" }, { status: 501 });
  const state = randomBytes(24).toString("hex"), url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  for (const [k, v] of Object.entries({ client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: `${process.env.APP_URL}/api/google/callback`, response_type: "code", scope: GOOGLE_SCOPES.join(" "), access_type: "offline", prompt: "consent", state })) url.searchParams.set(k, v);
  const res = NextResponse.redirect(url);
  res.cookies.set("google_oauth", `${state}.${business}`, { httpOnly: true, sameSite: "lax", secure: process.env.APP_ENV === "production", maxAge: 600, path: "/api/google" });
  return res;
}
