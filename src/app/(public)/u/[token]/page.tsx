import { notFound } from "next/navigation";
import { Unsubscribe } from "@/components/public";
import { asPublic } from "@/server/sales/stripe";
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const from = /^[0-9a-f-]{36}$/i.test(token) ? await asPublic(async (tx) => (await tx`select app.unsubscribe_from(${token}) as n`)[0].n as string | null) : null;
  if (!from) notFound();
  // A button, not the visit itself: mail scanners open links and must not unsubscribe people.
  return <section className="grid gap-4"><h1 className="text-2xl font-semibold tracking-tight">Stop emails from {from}</h1><Unsubscribe token={token} from={from} /></section>;
}
