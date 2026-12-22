import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { supabaseServer } from "@/server/supabase";

/** Landing point for confirmation and reset emails. Handles PKCE codes and token hashes. */
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams, next = p.get("next") ?? "/dashboard";
  const auth = (await supabaseServer()).auth, code = p.get("code"), token_hash = p.get("token_hash");
  const { error } = code ? await auth.exchangeCodeForSession(code) : token_hash ? await auth.verifyOtp({ token_hash, type: (p.get("type") ?? "email") as EmailOtpType }) : { error: new Error("missing code") };
  const to = error ? "/login?error=link" : /^\/(?![/\\])/.test(next) ? next : "/dashboard";
  return NextResponse.redirect(new URL(to, process.env.APP_URL ?? req.url));
}
