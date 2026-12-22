import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { rateLimit } from "@/server/db";
import { asPublic } from "@/server/sales/stripe";

const MAX = 64_000, say = (status: number, result: string) => NextResponse.json({ result }, { status });
/** Starts a workflow. The caller sends its secret as a bearer token, and an Idempotency-Key if it may send the same event twice. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params, token = /^Bearer (\S{20,200})$/.exec(req.headers.get("authorization") ?? "")?.[1], key = req.headers.get("idempotency-key");
  if (!/^[0-9a-f-]{36}$/i.test(id) || !token) return say(401, "unauthorized");
  if (Number(req.headers.get("content-length") ?? 0) > MAX) return say(413, "too large");
  if (key && key.length > 200) return say(400, "idempotency key too long");
  try {
    if (!(await rateLimit(`hook:${id}`, 300, 60))) return say(429, "too many requests");
    const body = await req.text(); if (body.length > MAX) return say(413, "too large");
    let data: unknown; try { data = JSON.parse(body); } catch { return say(400, "send a JSON object"); }
    if (!data || typeof data !== "object" || Array.isArray(data)) return say(400, "send a JSON object");
    const r: string = await asPublic(async (tx) => (await tx`select app.receive_hook(${id}, ${createHash("sha256").update(token).digest("hex")}, ${key ?? randomUUID()}, ${tx.json(data as never)}) as r`)[0].r);
    return say(r === "accepted" ? 202 : r === "unknown" ? 401 : r === "inactive" ? 409 : 200, r === "unknown" ? "unauthorized" : r);
  } catch (e) { console.error("incoming webhook failed:", e instanceof Error ? e.message : e); return say(500, "error"); }
}
