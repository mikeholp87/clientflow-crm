import { toMessage } from "@/server/action";
import { getVerifiedUser } from "@/server/context";
import { withUser } from "@/server/db";
import { limited } from "@/server/limit";
import { isUuid } from "@/server/marketing";
import { readUpload } from "@/server/service";
export async function POST(req: Request) {
  const user = await getVerifiedUser();
  if (!user) return Response.json({ error: "Sign in first" }, { status: 401 });
  if (await limited("portal-file", user.id, 30)) return Response.json({ error: "Too many files. Wait 15 minutes and try again." }, { status: 429 });
  const up = await readUpload(req);
  if (up instanceof Response) return up;
  const access = up.form.get("access"), message = up.form.get("message_id");
  if (!isUuid(access) || !isUuid(message)) return Response.json({ error: "Not found" }, { status: 404 });
  try { return Response.json({ id: await withUser(user.id, async (tx) => (await tx`select app.portal_attach(${access}, ${message}, ${up.name}, ${up.bytes}) as r`)[0].r) }); }
  catch (e) { return Response.json({ error: toMessage(e) }, { status: 400 }); }
}
