import { notFound } from "next/navigation";
import { Answer } from "@/components/public";
import { Priced } from "@/components/priced";
import { Button } from "@/components/ui/button";
import { getUser } from "@/server/context";
import { publicDocument } from "@/server/sales/stripe";
import { DOCUMENT } from "@/lib/billing";
import { date } from "@/lib/format";
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params, p = await publicDocument(token, !(await getUser())); // a preview by the team does not count as opened
  if (!p) notFound();
  const kind = DOCUMENT[p.kind].toLowerCase();
  return <>
    <header className="grid gap-1 border-t-4 pt-6" style={{ borderColor: p.brand.color }}><p className="font-medium">{p.brand.name}</p><h1 className="text-2xl font-semibold tracking-tight text-balance">{p.title}</h1><p className="text-sm text-muted-foreground">{p.client && `For ${p.client}. `}Sent {date(p.created_at, "UTC")}{p.expires_on && `, valid until ${date(p.expires_on, "UTC")}`}</p></header>
    {p.sections.map((s, i) => <section key={i}><h2 className="mb-1 font-medium">{s.heading}</h2><p className="text-sm leading-relaxed whitespace-pre-wrap">{s.body}</p></section>)}
    {p.items.length > 0 && <section className="grid grid-cols-1 gap-2"><h2 className="font-medium">Pricing</h2><Priced lines={p.items} currency={p.currency} /></section>}
    {p.schedule.length > 0 && <section><h2 className="mb-1 font-medium">Payment schedule</h2><ul className="text-sm">{p.schedule.map((m, i) => <li key={i}>{m.label}: {m.percent}%, due {m.days ? `${m.days} days after acceptance` : "on acceptance"}</li>)}</ul></section>}
    {p.status === "sent" ? p.expired ? <p className="rounded-lg border bg-muted p-4 text-sm">This {kind} has expired. Contact {p.brand.name} for a new one.</p> : <Answer token={token} version={p.version} kind={kind} /> : <p role="status" className="rounded-lg border bg-muted p-4 text-sm">{p.status === "accepted" ? "Accepted" : "Declined"} by {p.answered_name} on {date(p.answered_at, "UTC", true)} UTC.</p>}
    <div><Button variant="outline" size="sm" nativeButton={false} render={<a href={`/api/public/pdf/document/${token}`} />}>Download PDF</Button></div></>;
}
