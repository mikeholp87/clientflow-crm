import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { AsUser } from "../action";
import { loadContext, type Context } from "../access";
import { rateLimit, withUser, type Key } from "../db";
import { asPublic } from "../sales/stripe";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
/** A new key and the parts of it that are stored. The key itself is shown once and never saved. */
export function mintKey() { const token = `amj_${randomBytes(32).toString("base64url")}`; return { token, prefix: token.slice(0, 10), token_hash: hash(token) }; }

export const PER_MINUTE = 120;
export type Caller = { key: Key; ctx: Context; asUser: AsUser };
export class ApiError extends Error { constructor(readonly status: number, readonly code: string, message: string, readonly fields?: Record<string, string>) { super(message); } }

/** Who is calling. Only the Authorization header counts: no cookies, and no keys in addresses, which end up in logs. */
export async function authenticate(req: Request): Promise<Caller> {
  const token = /^Bearer (amj_[A-Za-z0-9_-]{43})$/.exec(req.headers.get("authorization") ?? "")?.[1];
  const key = token ? await asPublic(async (tx) => (await tx`select app.use_api_key(${hash(token)}) as k`)[0].k as Key | null) : null;
  if (!key) throw new ApiError(401, "unauthorized", "Send a valid API key as Authorization: Bearer <key>. It may be missing, expired or revoked.");
  if (!(await rateLimit(`api:${key.id}`, PER_MINUTE, 60))) throw new ApiError(429, "rate_limited", `This key made more than ${PER_MINUTE} requests in a minute. Wait and try again.`);
  const ctx = await loadContext(key.user, key.org, key.business ?? undefined, key);
  if (!ctx) throw new ApiError(401, "unauthorized", "The person who made this key is no longer in the workspace.");
  return { key, ctx, asUser: (fn) => withUser(key.user, fn, key) };
}
