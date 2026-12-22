import "server-only";
import type { Tx } from "../db";
import type { Scope } from "./contacts";

export async function savedViews(tx: Tx, ctx: Scope, entity: string) {
  return [...(await tx<{ id: string; name: string; query: string }[]>`select id, name, query from saved_views where org_id = ${ctx.orgId} and entity = ${entity} order by name`)];
}
export async function recordTags(tx: Tx, col: "contact_id" | "company_id" | "deal_id", id: string) {
  return [...(await tx<{ name: string; color: string }[]>`select t.name, t.color from entity_tags e join tags t on t.id = e.tag_id where e.${tx(col)} = ${id} order by t.name`)];
}
