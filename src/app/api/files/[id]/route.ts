import { getContext } from "@/server/context";
import { withUser } from "@/server/db";
import { isUuid } from "@/server/marketing";
import { download } from "@/server/service";
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const [ctx, { id }] = [await getContext(), await params];
  if (!ctx) return new Response("Sign in first", { status: 401 });
  const [f] = isUuid(id) ? await withUser(ctx.userId, (tx) => tx`select name, content from files where id = ${id} and org_id = ${ctx.orgId}`) : [];
  return f ? download(f.name, f.content) : new Response("Not found", { status: 404 });
}
