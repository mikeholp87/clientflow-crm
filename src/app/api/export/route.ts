import { getContext } from "@/server/context";
import { withUser } from "@/server/db";

const SECRET = ["token_hash", "share_token", "unsubscribe_token", "search"];
/** Everything the workspace holds, one JSON object per line. It runs under the owner's own access, so other people's private views and chats stay out. */
export async function GET() {
  const ctx = await getContext();
  if (ctx?.role !== "owner") return new Response("Only an owner can export the whole workspace.", { status: 403 });
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const line = (table: string, row: unknown) => encoder.encode(`${JSON.stringify({ table, row })}\n`);
      try {
        await withUser(ctx.userId, async (tx) => {
          const tables = await tx<{ name: string; columns: string[] }[]>`select c.table_name as name, array_agg(c.column_name::text order by c.ordinal_position) as columns from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
            where c.table_schema = 'public' and c.column_name <> all(${SECRET}) and c.udt_name <> 'bytea' and has_column_privilege(format('public.%I', c.table_name), c.column_name, 'select') group by 1 having bool_or(c.column_name = 'org_id') order by 1`;
          for (const row of await tx`select id, name, created_at, retention_months from organizations where id = ${ctx.orgId}`) controller.enqueue(line("organizations", row));
          for (const row of await tx`select p.id, p.email::text, p.full_name, p.timezone from profiles p join memberships m on m.user_id = p.id where m.org_id = ${ctx.orgId}`) controller.enqueue(line("profiles", row));
          for (const t of tables) for await (const rows of tx`select ${tx(t.columns)} from ${tx(t.name)} where org_id = ${ctx.orgId}`.cursor(500)) for (const row of rows) controller.enqueue(line(t.name, row));
          await tx`select app.log_event(${ctx.orgId}, 'export', 'organizations', '{}')`;
        });
        controller.close();
      } catch (e) { console.error("workspace export failed", e); controller.error(new Error("Export failed")); }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "content-disposition": `attachment; filename="workspace-${new Date().toISOString().slice(0, 10)}.ndjson"`, "cache-control": "no-store" } });
}
