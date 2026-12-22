import { getVerifiedUser } from "@/server/context";
import { withUser } from "@/server/db";
import { isUuid } from "@/server/marketing";
import { download } from "@/server/service";
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const [user, { id }] = [await getVerifiedUser(), await params];
  if (!user) return new Response("Sign in first", { status: 401 });
  const [f] = isUuid(id) ? await withUser(user.id, (tx) => tx`select * from app.portal_file(${id})`) : [];
  return f ? download(f.name, f.content) : new Response("Not found", { status: 404 });
}
