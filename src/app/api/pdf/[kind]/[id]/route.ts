import { getContext } from "@/server/context";
import { withUser } from "@/server/db";
import { slugify } from "@/lib/format";
import { listAssessments } from "@/server/revenue/assess";
import { publicInvoice } from "@/server/sales/stripe";
import { assessmentPdf, invoicePdf, proposalPdf, type Brand } from "@/server/revenue/pdf";
import { listProposals } from "@/server/revenue/propose";
import { isId } from "@/server/revenue/state";

const file = (pdf: Buffer, name: string) => new Response(new Uint8Array(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${slugify(name).slice(0, 80)}.pdf"`, "cache-control": "private, no-store" } });

export async function GET(_: Request, { params }: { params: Promise<{ kind: string; id: string }> }) {
  const [ctx, { kind, id }] = [await getContext(), await params];
  if (!ctx) return new Response("Sign in first", { status: 401 });
  if (!isId(id) || !["assessment", "proposal", "invoice"].includes(kind)) return new Response("Not found", { status: 404 });
  if (kind === "invoice") {
    const [i] = await withUser(ctx.userId, (tx) => tx`select share_token from invoices where id = ${id} and org_id = ${ctx.orgId} and status <> 'draft'`), inv = i && (await publicInvoice(i.share_token));
    return inv ? file(await invoicePdf(inv, inv.brand), `invoice-${inv.number}`) : new Response("Not found", { status: 404 });
  }
  const d = await withUser(ctx.userId, async (tx) => {
    const [r] = kind === "assessment" ? (await listAssessments(tx, ctx, { id })).filter((a) => a.status === "completed") : await listProposals(tx, ctx, id);
    if (!r) return null;
    const [brand] = await tx<Brand[]>`select name, color, website, booking_url from businesses where id = ${r.business_id}`;
    return { r, brand };
  });
  if (!d?.brand) return new Response("Not found", { status: 404 });
  const title = "title" in d.r ? d.r.title : `website-review-${d.r.name}`, pdf = "title" in d.r ? await proposalPdf(d.r, d.brand) : await assessmentPdf(d.r, d.brand);
  return file(pdf, title);
}
