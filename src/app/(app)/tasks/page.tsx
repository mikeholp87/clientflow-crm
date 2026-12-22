import type { Metadata } from "next";
import Link from "@/components/link";
import { Button } from "@/components/ui/button";
import { TaskList } from "@/components/crm/record-page";
import { Page, Panel, Tabs } from "@/components/crm/ui";
import { requireContext } from "@/server/context";
import { withUser } from "@/server/db";
import type { ListParams } from "@/server/crm/contacts";
import { listTasks } from "@/server/crm/records";

export const metadata: Metadata = { title: "Tasks" };
const VIEWS = [["open", "Open"], ["overdue", "Overdue"], ["today", "Due today"], ["done", "Completed"]];
export default async function Tasks({ searchParams }: { searchParams: Promise<ListParams> }) {
  const [ctx, p] = [await requireContext("tasks.read"), await searchParams];
  const d = await withUser(ctx.userId, (tx) => listTasks(tx, ctx, { ...p, size: "50" }));
  const href = (o: ListParams) => `/tasks?${new URLSearchParams(Object.entries({ view: p.view, assignee: p.assignee, q: p.q, ...o }).filter((e): e is [string, string] => !!e[1]))}`;
  const view = p.view ?? "open";
  return (
    <Page title="Tasks" count={d.total}>
      <div className="flex flex-wrap items-center justify-between gap-2"><Tabs items={VIEWS.map(([k, label]) => ({ label, href: href({ view: k }), active: view === k }))} />
        <Tabs items={[{ label: "Everyone", href: href({ assignee: undefined }), active: !p.assignee }, { label: "Assigned to me", href: href({ assignee: "me" }), active: p.assignee === "me" }]} /></div>
      {p.q && <p className="text-sm text-muted-foreground">Matching &ldquo;{p.q}&rdquo;. <Link className="text-primary hover:underline" href={href({ q: undefined })}>Clear</Link></p>}
      <Panel><TaskList tasks={d.rows} link={ctx.businessId ? { business_id: ctx.businessId } : {}} showLinks /></Panel>
      {d.total > d.size && <div className="flex justify-end gap-2">{d.page > 1 && <Button variant="outline" size="sm" nativeButton={false} render={<Link href={href({ page: String(d.page - 1) })} />}>Previous</Button>}{d.page * d.size < d.total && <Button variant="outline" size="sm" nativeButton={false} render={<Link href={href({ page: String(d.page + 1) })} />}>Next</Button>}</div>}
    </Page>
  );
}
