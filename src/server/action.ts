import "server-only";
import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { z } from "zod";
import { getContext, type Context } from "./context";
import { withUser, type Tx } from "./db";
import { UserError } from "./errors";

export type Result<T = undefined> = { ok: true; data: T } | { ok: false; error: string; fields?: Record<string, string> };

export { UserError };

const CONSTRAINTS: Record<string, string> = {
  contact_emails_org_id_email_key: "Another contact in this organization already uses that email address.",
  companies_domain: "A company with that domain already exists.",
  businesses_org_id_slug_key: "A business with that name already exists.",
  tags_org_id_name_key: "That tag already exists.",
  custom_fields_org_id_entity_key_key: "A field with that key already exists.",
  saved_views_org_id_user_id_entity_name_key: "You already have a view with that name.",
  invitations_pending: "That person already has a pending invitation.",
};

export function toMessage(e: unknown): string {
  if (e instanceof UserError) return e.message;
  const pg = e as { code?: string; message?: string; constraint_name?: string };
  if (pg.code === "P0001") return pg.message ?? "Request rejected"; // raised by our own triggers
  if (pg.code === "42501") return "You do not have permission to do that.";
  if (pg.code === "23505") return CONSTRAINTS[pg.constraint_name ?? ""] ?? "That record already exists.";
  if (pg.code === "23503") return "A linked record was not found, or this record is still in use.";
  if (pg.code === "23514" || pg.code === "22P02") return "One of the values is not valid.";
  console.error(e);
  return "Something went wrong. Nothing was saved.";
}

export type AsUser = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

/** Validates input, checks the permission, and runs fn in one RLS-scoped transaction. */
export function action<S extends z.ZodType, T>(schema: S, permission: string | null, fn: (tx: Tx, input: z.output<S>, ctx: Context) => Promise<T>) {
  return slowAction(schema, permission, (asUser, input: z.output<S>, ctx) => asUser((tx) => fn(tx, input, ctx)));
}
/** Same checks, but fn opens its own short transactions. Use it when calling an outside service, so no database connection waits on the network. */
export function slowAction<S extends z.ZodType, T>(schema: S, permission: string | null, fn: (asUser: AsUser, input: z.output<S>, ctx: Context) => Promise<T>) {
  return async (raw: z.input<S>): Promise<Result<T>> => {
    try {
      const ctx = await getContext();
      if (!ctx) return { ok: false, error: "Your session has expired. Sign in again." };
      if (permission && !ctx.permissions.includes(permission)) return { ok: false, error: "You do not have permission to do that." };
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        const fields = Object.fromEntries(parsed.error.issues.map((i) => [i.path.join("."), i.message]));
        return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input", fields };
      }
      const data = await fn((run) => withUser(ctx.userId, run), parsed.data, ctx);
      revalidatePath("/", "layout");
      return { ok: true, data };
    } catch (e) {
      unstable_rethrow(e);
      return { ok: false, error: toMessage(e) };
    }
  };
}
