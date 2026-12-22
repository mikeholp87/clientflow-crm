import { type NextRequest } from "next/server";
import { getContext } from "@/server/context";
import { withUser } from "@/server/db";
import { contactWhere } from "@/server/crm/contacts";
import { csvCell } from "@/lib/format";

const COLUMNS = ["first_name", "last_name", "emails", "phones", "company", "job_title", "website", "linkedin_url", "country", "city", "lifecycle_stage", "lead_status", "lead_score", "source", "owner", "tags", "last_contacted_at", "next_follow_up_at", "created_at", "id"];
export async function GET(req: NextRequest) {
  const ctx = await getContext();
  if (!ctx?.permissions.includes("contacts.export")) return new Response("You do not have permission to export contacts.", { status: 403 });
  const p = Object.fromEntries(req.nextUrl.searchParams);
  const encoder = new TextEncoder();
  // Streams from a cursor, so exporting 100k contacts never holds them all in memory.
  const stream = new ReadableStream({
    async start(controller) {
      try {
        controller.enqueue(encoder.encode(`${COLUMNS.join(",")}\r\n`));
        await withUser(ctx.userId, async (tx) => {
          const q = tx`select c.*, co.name as company, s.name::text as source, coalesce(nullif(o.full_name,''), o.email::text) as owner,
              array(select email::text from contact_emails e where e.contact_id = c.id order by is_primary desc, created_at) as emails, array(select phone from contact_phones h where h.contact_id = c.id) as phones,
              array(select t.name::text from entity_tags x join tags t on t.id = x.tag_id where x.contact_id = c.id order by 1) as tags
            from contacts c left join companies co on co.id = c.company_id left join lead_sources s on s.id = c.source_id left join profiles o on o.id = c.owner_id
            where ${contactWhere(tx, ctx, p, p.leads === "1")} order by c.created_at desc, c.id`;
          for await (const rows of q.cursor(1000)) controller.enqueue(encoder.encode(rows.map((r) => COLUMNS.map((k) => csvCell(r[k])).join(",")).join("\r\n") + "\r\n"));
          await tx`select app.log_event(${ctx.orgId}, 'export', 'contacts', ${tx.json(p)})`;
        });
        controller.close();
      } catch (e) {
        console.error("export failed", e);
        controller.error(new Error("Export failed"));
      }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="contacts-${new Date().toISOString().slice(0, 10)}.csv"`, "Cache-Control": "no-store" } });
}
