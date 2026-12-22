import { z } from "zod";
import { getContext } from "@/server/context";
import { toMessage } from "@/server/action";
import { withUser } from "@/server/db";
import { readUpload } from "@/server/service";

const id = z.uuid(), target = z.union([z.object({ message_id: id }), z.object({ contact_id: id, business_id: id }), z.object({ company_id: id, business_id: id })]);
/** Attaches one file to a ticket message, a contact or a company. RLS decides whether that is allowed. */
export async function POST(req: Request) {
  const ctx = await getContext();
  if (!ctx) return Response.json({ error: "Sign in first" }, { status: 401 });
  const up = await readUpload(req);
  if (up instanceof Response) return up;
  const p = target.safeParse(Object.fromEntries([...up.form].filter(([k]) => k !== "file")));
  if (!p.success) return Response.json({ error: "Choose where this file belongs." }, { status: 400 });
  try {
    return Response.json({ id: await withUser(ctx.userId, async (tx) => {
      const business = "message_id" in p.data ? (await tx`select t.business_id from ticket_messages m join customer_tickets t on t.id = m.ticket_id where m.id = ${p.data.message_id} and m.org_id = ${ctx.orgId}`)[0]?.business_id : p.data.business_id;
      return (await tx`insert into files ${tx({ ...p.data, org_id: ctx.orgId, business_id: business ?? null, name: up.name, size: up.bytes.length, content: up.bytes })} returning id`)[0].id;
    }) });
  } catch (e) { return Response.json({ error: toMessage(e) }, { status: 400 }); }
}
