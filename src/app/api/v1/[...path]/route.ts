import { BODY_LIMIT, call, find, toApiError } from "@/server/api/call";
import { ApiError, authenticate } from "@/server/api/keys";

async function handle(req: Request, { params }: { params: Promise<{ path: string[] }> }): Promise<Response> {
  const headers: Record<string, string> = { "cache-control": "no-store" };
  try {
    const caller = await authenticate(req), hit = find(req.method, (await params).path.join("/"));
    if (!hit) throw new ApiError(404, "not_found", "No such address. See /api/v1/openapi.json for the ones that exist.");
    if ("allow" in hit) { headers.allow = hit.allow.join(", "); throw new ApiError(405, "method_not_allowed", `Use ${hit.allow.join(" or ")} here.`); }
    const input: Record<string, unknown> = {};
    if (req.method === "GET") for (const [k, v] of new URL(req.url).searchParams) input[k] = v;
    else {
      if (!/^application\/json\b/i.test(req.headers.get("content-type") ?? "")) throw new ApiError(415, "unsupported_media_type", "Send a JSON body with Content-Type: application/json.");
      const text = Number(req.headers.get("content-length") ?? 0) > BODY_LIMIT ? null : await req.text();
      if (text === null || text.length > BODY_LIMIT) throw new ApiError(413, "too_large", "The body is too large.");
      let body: unknown; try { body = JSON.parse(text || "{}"); } catch { throw new ApiError(400, "invalid_json", "The body is not valid JSON."); }
      if (typeof body !== "object" || body === null || Array.isArray(body)) throw new ApiError(400, "invalid_json", "The body must be a JSON object.");
      Object.assign(input, body);
    }
    // The address decides which record is meant, whatever the body says.
    const data = await call(hit.endpoint, caller, { ...input, ...hit.params });
    return Response.json(data, { status: req.method === "POST" ? 201 : 200, headers });
  } catch (e) {
    const x = toApiError(e);
    if (x.status === 401) headers["www-authenticate"] = "Bearer";
    if (x.status === 429) headers["retry-after"] = "60";
    return Response.json({ error: { code: x.code, message: x.message, ...(x.fields ? { fields: x.fields } : {}) } }, { status: x.status, headers });
  }
}
export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
