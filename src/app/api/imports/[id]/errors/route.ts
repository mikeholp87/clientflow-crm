import { getContext } from "@/server/context";
import { withUser } from "@/server/db";
import { csvCell } from "@/lib/format";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await getContext(), await params];
  if (!ctx?.permissions.includes("contacts.import") || !/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const d = await withUser(ctx.userId, async (tx) => {
    const [imp] = await tx`select headers from imports where id = ${id} and org_id = ${ctx.orgId}`;
    return imp ? { headers: imp.headers as string[], rows: await tx`select row_no, outcome, error, data from import_rows where import_id = ${id} and error is not null order by row_no` } : null;
  });
  if (!d) return new Response("Not found", { status: 404 });
  const csv = [["row", "outcome", "reason", ...d.headers], ...d.rows.map((r) => [r.row_no, r.outcome, r.error, ...d.headers.map((h) => r.data[h])])].map((r) => r.map(csvCell).join(",")).join("\r\n");
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="import-issues.csv"`, "Cache-Control": "no-store" } });
}
