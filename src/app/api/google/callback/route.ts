import { NextResponse, type NextRequest } from "next/server";
import { googleToken } from "@/server/comms/providers";
import { getContext } from "@/server/context";
import { seal } from "@/server/crypto";
import { withUser } from "@/server/db";
export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams, [state, business] = (req.cookies.get("google_oauth")?.value ?? "").split("."), ctx = await getContext();
  const done = (q: string) => { const r = NextResponse.redirect(new URL(`/integrations?${q}`, process.env.APP_URL)); r.cookies.set("google_oauth", "", { maxAge: 0, path: "/api/google" }); return r; };
  if (!ctx || !state || state !== p.get("state") || !p.get("code")) return done("error=google");
  try {
    const t = await googleToken({ grant_type: "authorization_code", code: p.get("code")!, redirect_uri: `${process.env.APP_URL}/api/google/callback` });
    // The ID token came straight from Google over TLS, so its payload can be read without checking the signature.
    const who = JSON.parse(Buffer.from((t.id_token ?? "").split(".")[1] ?? "", "base64url").toString()) as { email?: string };
    if (!t.refresh_token || !who.email || !t.scope?.includes("gmail.send") || !t.scope.includes("gmail.readonly")) return done("error=scopes");
    await withUser(ctx.userId, async (tx) => {
      const [m] = await tx`insert into mailboxes (org_id, business_id, provider, address) values (${ctx.orgId}, ${business}, 'gmail', ${who.email!}) on conflict (org_id, address) do update set status = 'connected', last_error = null returning id`;
      await tx`select app.set_mailbox_secret(${m.id}, ${seal(t.refresh_token!, m.id)})`;
    });
    return done("connected=1");
  } catch (e) { console.error("google connect failed:", e instanceof Error ? e.message : "unknown"); return done("error=google"); }
}
