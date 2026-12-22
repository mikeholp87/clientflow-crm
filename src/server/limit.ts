import "server-only";
import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { rateLimit } from "./db";

/** True when this person or address made too many attempts in 15 minutes. */
export async function limited(scope: string, who: string, max: number) {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
  const hash = createHash("sha256").update(who.toLowerCase()).digest("hex").slice(0, 32);
  const [a, b] = await Promise.all([rateLimit(`${scope}:id:${hash}`, max, 900), rateLimit(`${scope}:ip:${ip}`, max * 5, 900)]);
  return !(a && b);
}
