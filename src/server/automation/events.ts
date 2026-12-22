import "server-only";
import type { AsUser } from "../action";
import { deliver } from "./steps";
import type { postJson } from "../revenue/web";

/** Sends one subscribed event. The id is the same for every attempt, so the receiver can drop repeats, and a failure can safely be tried again. */
export async function sendEvent(asUser: AsUser, id: string, last: boolean, post?: typeof postJson) {
  const [d] = await asUser((tx) => tx<{ target_id: string; payload: Record<string, unknown>; url: string; cipher: string }[]>`select d.target_id, d.payload, t.url, t.cipher from webhook_deliveries d cross join lateral app.webhook_target(d.target_id) t where d.id = ${id} and d.status = 'waiting'`);
  if (!d) return;
  let problem: string | null = null;
  try { await deliver(asUser, d.target_id, d, id, { id, ...d.payload }, post); } catch (e) { problem = e instanceof Error ? e.message : "The call failed."; }
  await asUser((tx) => tx`select app.finish_delivery(${id}, ${problem}, ${last})`);
  if (problem) throw new Error(problem);
}
