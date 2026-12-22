import { limited } from "@/server/limit";
import { invoicePdf, proposalPdf } from "@/server/revenue/pdf";
import { publicDocument, publicInvoice } from "@/server/sales/stripe";
import { slugify } from "@/lib/format";
export async function GET(_: Request, { params }: { params: Promise<{ kind: string; token: string }> }) {
  const { kind, token } = await params;
  if (await limited("pdf", token, 30)) return new Response("Too many requests", { status: 429 });
  const i = kind === "invoice" ? await publicInvoice(token) : null, d = kind === "document" ? await publicDocument(token) : null;
  if (!i && !d) return new Response("Not found", { status: 404 });
  const pdf = i ? await invoicePdf(i, i.brand) : await proposalPdf(d!, d!.brand);
  return new Response(new Uint8Array(pdf), { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${slugify(i ? `invoice-${i.number}` : d!.title).slice(0, 80)}.pdf"`, "cache-control": "private, no-store" } });
}
