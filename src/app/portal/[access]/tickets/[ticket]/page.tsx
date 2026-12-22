import { notFound, redirect } from "next/navigation";
import Link from "@/components/link";
import { PortalMessage } from "@/components/portal";
import { TICKET_STATUS } from "@/lib/forms";
import { date, fileSize } from "@/lib/format";
import { cn } from "@/lib/utils";
import { getVerifiedUser } from "@/server/context";
import { withUser } from "@/server/db";
import { portalTicket } from "@/server/service";
export default async function Page({ params }: { params: Promise<{ access: string; ticket: string }> }) {
  const [user, { access, ticket }] = [await getVerifiedUser(), await params];
  if (!user) redirect("/login?next=/portal");
  const t = await withUser(user.id, (tx) => portalTicket(tx, access, ticket));
  if (!t) notFound();
  return <><header className="grid gap-1"><Link className="text-sm text-primary hover:underline" href={`/portal/${access}`}>Back to overview</Link><h1 className="text-xl font-semibold tracking-tight break-words">#{t.number} {t.subject}</h1><p className="text-sm text-muted-foreground">{t.status === "awaiting" ? "Waiting for your reply" : TICKET_STATUS[t.status]}. Opened {date(t.created_at, "UTC")}.</p></header>
    <ol className="grid grid-cols-1 gap-3">{t.messages.map((m) => <li key={m.id} className={cn("grid grid-cols-1 gap-2 rounded-lg border p-4 text-sm", m.mine ? "bg-card" : "bg-muted/50")}><p className="text-xs text-muted-foreground">{m.mine ? "Customer" : m.author ?? "Support"}, {date(m.at, "UTC", true)} UTC</p><p className="break-words whitespace-pre-wrap">{m.body}</p>
      {m.files.map((f) => <a key={f.id} className="justify-self-start break-all text-primary hover:underline" href={`/api/portal/files/${f.id}`} download>{f.name} ({fileSize(f.size)})</a>)}</li>)}</ol>
    <PortalMessage access={access} ticket={ticket} /></>;
}
