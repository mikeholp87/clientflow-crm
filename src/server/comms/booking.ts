import "server-only";
import { z } from "zod";
import { sql } from "../db";
import { open, validSignature } from "../crypto";

const payload = z.object({
  triggerEvent: z.string(), createdAt: z.string().optional(),
  payload: z.object({ uid: z.string().max(200), rescheduleUid: z.string().max(200).nullish(), title: z.string().default("Meeting"), startTime: z.coerce.date(), endTime: z.coerce.date(), location: z.string().nullish(), attendees: z.array(z.object({ email: z.email(), name: z.string().default("") })).min(1) }),
});
const EVENTS: Record<string, string> = { BOOKING_CREATED: "created", BOOKING_RESCHEDULED: "rescheduled", BOOKING_CANCELLED: "canceled" };

/** Handles a Cal.com webhook. Returns the HTTP status and a short result. */
export async function receiveCal(endpoint: string, body: string, signature: string | null): Promise<[number, string]> {
  if (!z.uuid().safeParse(endpoint).success) return [404, "unknown"];
  return sql.begin(async (tx): Promise<[number, string]> => {
    await tx`select set_config('role', 'anon', true)`;
    const [{ c }] = await tx`select app.webhook_secret(${endpoint}) as c`;
    if (!c) return [404, "unknown"];
    if (!validSignature(body, open(c, endpoint), signature)) return [401, "bad signature"];
    let json: unknown; try { json = JSON.parse(body); } catch { return [400, "not JSON"]; }
    const name = (json as { triggerEvent?: string }).triggerEvent ?? "";
    if (!EVENTS[name]) return [200, "ignored"];
    const p = payload.safeParse(json);
    if (!p.success) return [400, "unexpected payload"];
    const b = p.data.payload, who = b.attendees[0];
    const [{ r }] = await tx`select app.receive_booking(${endpoint}, ${`${name}:${b.uid}:${b.startTime.toISOString()}`}, ${EVENTS[name]}, ${b.uid}, ${b.rescheduleUid ?? null}, ${b.title}, ${b.startTime}, ${b.endTime}, ${b.location ?? null}, ${who.email}, ${who.name}) as r`;
    return [200, r];
  });
}
