import { notFound } from "next/navigation";
import { Pay } from "@/components/public";
import { Priced } from "@/components/priced";
import { Button } from "@/components/ui/button";
import { publicInvoice } from "@/server/sales/stripe";
import { date, money } from "@/lib/format";
export default async function Page({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ paid?: string }> }) {
  const [{ token }, { paid }] = [await params, await searchParams], i = await publicInvoice(token);
  if (!i) notFound();
  const balance = Math.max(0, i.total_minor - i.paid_minor);
  return <>
    <header className="grid gap-1 border-t-4 pt-6" style={{ borderColor: i.brand.color }}><p className="font-medium">{i.from.legal_name || i.brand.name}</p><h1 className="text-2xl font-semibold tracking-tight">Invoice {i.number}</h1><p className="text-sm text-muted-foreground">{i.bill_to && `For ${i.bill_to}. `}Issued {date(i.issued_on, "UTC")}, due {date(i.due_on, "UTC")}</p>{i.from.address && <p className="text-sm whitespace-pre-wrap text-muted-foreground">{i.from.address}</p>}{i.from.tax_number && <p className="text-sm text-muted-foreground">Tax number: {i.from.tax_number}</p>}</header>
    <Priced lines={i.items.map((x) => ({ ...x, interval: null }))} currency={i.currency} />
    {i.note && <p className="text-sm whitespace-pre-wrap">{i.note}</p>}
    {i.status === "void" ? <p role="status" className="rounded-lg border bg-muted p-4 text-sm">This invoice was canceled. Nothing is due.</p> : balance === 0 ? <p role="status" className="rounded-lg border bg-muted p-4 text-sm">Paid in full. Thank you.</p>
      : paid ? <p role="status" className="rounded-lg border bg-muted p-4 text-sm">Thank you. The payment appears here once Stripe confirms it. Some payment methods take a few days.</p>
      : <div className="grid grid-cols-1 gap-3"><p className="text-sm">{i.paid_minor > 0 && `${money(i.paid_minor, i.currency)} paid. `}<strong>{money(balance, i.currency)} due.</strong></p>{i.payable && <Pay token={token} label={`Pay ${money(balance, i.currency)}`} />}</div>}
    {i.from.footer && <p className="text-sm whitespace-pre-wrap text-muted-foreground">{i.from.footer}</p>}
    <div><Button variant="outline" size="sm" nativeButton={false} render={<a href={`/api/public/pdf/invoice/${token}`} />}>Download PDF</Button></div></>;
}
