import "server-only";
import { notFound } from "next/navigation";
import { requireContext } from "../context";
import { withUser } from "../db";
import { listTargets, listWorkflows, versions } from "./state";

/** What the editor page needs. Workflows and sequences share it. */
export async function editorData(kind: "workflow" | "sequence", id: string) {
  const ctx = await requireContext("workflows.read");
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await withUser(ctx.userId, async (tx) => {
    const [w] = await listWorkflows(tx, ctx, kind, id); if (!w) return null;
    const list = async (q: Promise<ArrayLike<unknown>>) => Array.from(await q) as { value: string; label: string }[], targets = await listTargets(tx, ctx), of = (k: string) => targets.filter((t) => t.kind === k).map((t) => ({ value: t.id, label: t.name }));
    return { w, versions: await versions(tx, id), data: { sources: {
        mailbox: await list(tx`select id as value, address as label from mailboxes where org_id = ${ctx.orgId} and status = 'connected' order by address`), template: await list(tx`select id as value, name as label from email_templates where org_id = ${ctx.orgId} and archived_at is null order by lower(name)`),
        form: await list(tx`select id as value, name as label from forms where org_id = ${ctx.orgId} order by lower(name)`),
        target: of("webhook"), n8n: of("n8n") }, deals: [...(await tx<{ id: string; name: string }[]>`select id, title as name from deals where org_id = ${ctx.orgId} and archived_at is null and status = 'open' order by last_activity_at desc limit 200`)],
      hook: (await tx`select app.workflow_hook(${id}) as at`)[0].at as Date | null } };
  });
  if (!d) notFound();
  return d;
}
