import { bearerAuthChallengeResponse, OAuthError, OAuthErrorCode, originValidationResponse } from "@modelcontextprotocol/server";
import { toApiError } from "@/server/api/call";
import { authenticate } from "@/server/api/keys";
import { answer } from "@/server/api/mcp";

async function handle(req: Request): Promise<Response> {
  // A browser page on another site must not be able to talk to this through someone's browser.
  const blocked = originValidationResponse(req, [new URL(process.env.APP_URL ?? "http://localhost:3000").hostname]);
  if (blocked) return blocked;
  try { return await answer(await authenticate(req), req); }
  catch (e) {
    const x = toApiError(e);
    if (x.status === 401) return bearerAuthChallengeResponse(new OAuthError(OAuthErrorCode.InvalidToken, x.message));
    return Response.json({ jsonrpc: "2.0", error: { code: -32000, message: x.message }, id: null }, { status: x.status, headers: x.status === 429 ? { "retry-after": "60" } : {} });
  }
}
export { handle as GET, handle as POST, handle as DELETE };
