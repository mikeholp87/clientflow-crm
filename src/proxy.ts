import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

const PUBLIC = /^\/(login|signup|forgot-password|auth\/|invite\/|api\/health|api\/webhooks\/|api\/public\/|api\/v1\/|api\/mcp$|d\/|i\/|u\/|f\/|p\/|kb\/|portal\/invite\/|embed\.js$)/;

// Refreshes the session cookie and does an optimistic redirect. Real authorization happens in requireContext() and RLS.
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  const { data } = await supabase.auth.getClaims();
  if (!data?.claims && !PUBLIC.test(request.nextUrl.pathname)) {
    if (request.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    const url = new URL("/login", request.url);
    if (request.nextUrl.pathname !== "/") url.searchParams.set("next", request.nextUrl.pathname);
    return NextResponse.redirect(url);
  }
  return response;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|ico)$).*)"] };
