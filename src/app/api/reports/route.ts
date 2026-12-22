import type { NextRequest } from "next/server";
import { getContext } from "@/server/context";
import { withUser } from "@/server/db";
import { UserError } from "@/server/errors";
import { reportCsv, runReport, slug } from "@/server/reports";
import { reportPdf, type Brand } from "@/server/revenue/pdf";
import { isId } from "@/server/revenue/state";
import { reportSpec, type ReportResult } from "@/lib/report-spec";

/** A report as CSV or PDF, worked out now from its settings or taken from a stored run. */
export async function GET(req: NextRequest) {
  const ctx = await getContext(), { format, run, business, ...p } = Object.fromEntries(req.nextUrl.searchParams);
  if (!ctx?.permissions.includes("reports.read")) return new Response("You do not have permission to see reports.", { status: 403 });
  const spec = run ? null : reportSpec.safeParse(p);
  if (run ? !isId(run) : !spec?.success) return new Response("This report address is not valid.", { status: 400 });
  // "all" and an id come from saved reports, which keep their own business whatever is selected in the menu.
  const scope = business === "all" ? null : business ? ctx.businesses.find((b) => b.id === business)?.id : ctx.businessId;
  if (scope === undefined) return new Response("Not found", { status: 404 });
  try {
    const d = await withUser(ctx.userId, async (tx) => {
      const r = run ? ((await tx`select result from report_runs where id = ${run} and org_id = ${ctx.orgId}`)[0]?.result as ReportResult | undefined) : await runReport(tx, { ...ctx, businessId: scope }, spec!.data!);
      if (!r) return null;
      await tx`select app.log_event(${ctx.orgId}, 'export', 'reports', ${tx.json({ title: r.title, format: format === "pdf" ? "pdf" : "csv" })})`;
      const [brand] = scope ? await tx<Brand[]>`select name, color, website, null as booking_url from businesses where id = ${scope}` : [];
      return { r, brand: brand ?? { name: ctx.orgName, color: "#1D4ED8", website: null, booking_url: null } };
    });
    if (!d) return new Response("Not found", { status: 404 });
    const pdf = format === "pdf", body = pdf ? new Uint8Array(await reportPdf(d.r, d.brand)) : reportCsv(d.r);
    return new Response(body, { headers: { "content-type": pdf ? "application/pdf" : "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${slug(d.r)}.${pdf ? "pdf" : "csv"}"`, "cache-control": "private, no-store" } });
  } catch (e) { if (e instanceof UserError) return new Response(e.message, { status: 403 }); throw e; }
}
