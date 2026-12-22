import type { Metadata } from "next";
import Link from "@/components/link";
import { redirect } from "next/navigation";
import { MergeWith } from "@/components/crm/merge-with";
import { Empty, linkClass, Page, Pill } from "@/components/crm/ui";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import { findDuplicates } from "@/server/crm/contacts";
export const metadata: Metadata = { title: "Possible duplicates" };
export default async function Duplicates({ searchParams }: { searchParams: Promise<{ contact?: string }> }) {
  const [ctx, { contact }] = [await requireContext("contacts.delete"), await searchParams];
  if (!ctx.orgWide) redirect("/forbidden");
  const only = /^[0-9a-f-]{36}$/i.test(contact ?? "") ? contact : undefined;
  const pairs = await withUser(ctx.userId, (tx) => findDuplicates(tx, ctx, only));
  return (
    <Page title="Possible duplicates" count={pairs.length}>
      <p className="max-w-2xl text-sm text-muted-foreground">These are suggestions. Two people can share a name, so check before merging. Nothing is merged automatically. The first 200 pairs are shown.</p>
      {only && <MergeWith contact={only} />}
      <div className="rounded-lg border bg-card">{pairs.length === 0 ? <Empty title="No possible duplicates found">Email addresses are already unique, so this looks at phone numbers and names.</Empty> : <ul className="divide-y text-sm">{pairs.map((p) => <li key={p.a + p.b} className="flex flex-wrap items-center gap-3 px-4 py-2.5"><Pill color={p.strong ? "#D97706" : "#64748B"}>{p.reason}</Pill>
        <span className="min-w-0 flex-1">{([[p.a, p.a_name, p.a_email], [p.b, p.b_name, p.b_email]] as const).map(([id, n, e], i) => <span key={id}>{i > 0 && " and "}<Link className={linkClass} href={`/contacts/${id}`}>{n || e}</Link>{n && e && <span className="text-muted-foreground"> ({e})</span>}</span>)}</span><Link className="text-primary hover:underline" href={`/contacts/merge?a=${p.a}&b=${p.b}`}>Compare</Link></li>)}</ul>}</div>
    </Page>
  );
}
