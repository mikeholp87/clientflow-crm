import { redirect } from "next/navigation";
import Link from "@/components/link";
import { getVerifiedUser } from "@/server/context";
import { withUser } from "@/server/db";
import { myPortals } from "@/server/service";
export default async function Page() {
  const user = await getVerifiedUser();
  if (!user) redirect("/login?next=/portal");
  const list = await withUser(user.id, myPortals);
  if (list.length === 1) redirect(`/portal/${list[0].id}`);
  return <><h1 className="text-2xl font-semibold tracking-tight">Choose a business</h1>{list.length === 0 ? <p className="text-sm text-muted-foreground">This account has no portal access. Open the invitation link you received, or ask for a new one.</p>
    : <ul className="divide-y rounded-lg border bg-card">{list.map((p) => <li key={p.id}><Link href={`/portal/${p.id}`} className="flex items-center gap-3 px-4 py-3 font-medium hover:bg-muted/50"><span aria-hidden className="size-3 rounded-full" style={{ background: p.brand.color }} />{p.brand.name}</Link></li>)}</ul>}</>;
}
