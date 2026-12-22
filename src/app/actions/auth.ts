"use server";
import { createHash } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getUser } from "@/server/context";
import { withUser } from "@/server/db";
import { limited } from "@/server/limit";
import { toMessage } from "@/server/action";
import { supabaseServer } from "@/server/supabase";
import { DEFAULT_PIPELINES, DEFAULT_SOURCES, INITIAL_BUSINESSES, TIMEZONES } from "@/lib/constants";
import { slugify } from "@/lib/format";
import { password } from "@/lib/schemas";

export type FormState = { error?: string; message?: string } | undefined;
const email = z.email("Enter a valid email address").max(254);
const appUrl = () => process.env.APP_URL ?? "http://localhost:3000";
/** Only same-site paths, so ?next= cannot send people elsewhere. */
const safeNext = (v: FormDataEntryValue | null) => (typeof v === "string" && /^\/(?![/\\])/.test(v) ? v : "/dashboard");

const SLOW = "Too many attempts. Wait 15 minutes and try again.";

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const parsed = z.object({ email, password: z.string().min(1, "Enter your password") }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if (await limited("login", parsed.data.email, 10)) return { error: SLOW };
  const { error } = await (await supabaseServer()).auth.signInWithPassword(parsed.data);
  if (error) return { error: error.code === "email_not_confirmed" ? "Confirm your email address first. Check your inbox." : "Email or password is incorrect." };
  redirect(safeNext(form.get("next")));
}
export async function signup(_: FormState, form: FormData): Promise<FormState> {
  const parsed = z.object({ email, password, full_name: z.string().trim().min(1, "Enter your name").max(120) }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  if (await limited("signup", parsed.data.email, 5)) return { error: SLOW };
  const next = safeNext(form.get("next"));
  const { data, error } = await (await supabaseServer()).auth.signUp({
    email: parsed.data.email, password: parsed.data.password,
    options: { data: { full_name: parsed.data.full_name }, emailRedirectTo: `${appUrl()}/auth/confirm?next=${encodeURIComponent(next)}` },
  });
  if (error) return { error: error.code === "weak_password" ? "Choose a stronger password." : "Could not create the account. Try again." };
  if (data.session) redirect(next);
  // Same response whether or not the address is registered.
  return { message: "Check your email for a confirmation link." };
}
export async function forgotPassword(_: FormState, form: FormData): Promise<FormState> {
  const parsed = email.safeParse(form.get("email"));
  if (!parsed.success) return { error: "Enter a valid email address" };
  if (await limited("reset", parsed.data, 5)) return { error: SLOW };
  await (await supabaseServer()).auth.resetPasswordForEmail(parsed.data, { redirectTo: `${appUrl()}/auth/confirm?next=/auth/reset-password` });
  return { message: "If that address has an account, a reset link is on its way." };
}
export async function resetPassword(_: FormState, form: FormData): Promise<FormState> {
  const parsed = password.safeParse(form.get("password"));
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const { error } = await (await supabaseServer()).auth.updateUser({ password: parsed.data });
  if (error) return { error: error.code === "same_password" ? "Choose a password you have not used here." : "This reset link has expired. Request a new one." };
  redirect("/dashboard");
}
export async function logout() {
  await (await supabaseServer()).auth.signOut();
  const store = await cookies();
  store.delete("crm_org");
  store.delete("crm_business");
  redirect("/login");
}
export async function verifyMfa(_: FormState, form: FormData): Promise<FormState> {
  const user = await getUser();
  if (!user) redirect("/login");
  if (await limited("mfa", user.id, 8)) return { error: SLOW };
  const auth = (await supabaseServer()).auth;
  const { data } = await auth.mfa.listFactors();
  const factor = data?.totp[0];
  if (!factor) redirect("/dashboard");
  const { error } = await auth.mfa.challengeAndVerify({ factorId: factor.id, code: String(form.get("code") ?? "").replace(/\s/g, "") });
  if (error) return { error: "That code is not valid. Try the current one." };
  redirect("/dashboard");
}
export async function createWorkspace(_: FormState, form: FormData): Promise<FormState> {
  const user = await getUser();
  if (!user) redirect("/login");
  const name = String(form.get("name") ?? "").trim();
  const timezone = TIMEZONES.includes(String(form.get("timezone"))) ? String(form.get("timezone")) : "UTC";
  const picked = INITIAL_BUSINESSES.filter((b) => form.getAll("business").includes(b.name));
  const own = String(form.get("custom_business") ?? "").trim();
  if (own) picked.push({ name: own.slice(0, 120), website: "", color: "#2563EB", description: "" });
  if (!name || name.length > 120) return { error: "Name your organization" };
  if (!picked.length) return { error: "Add at least one business" };
  try {
    const org = await withUser(user.id, async (tx) => {
      const [{ org }] = await tx`select app.create_organization(${name}) as org`;
      await tx`update profiles set timezone = ${timezone} where id = ${user.id}`;
      for (const b of picked) await tx`insert into businesses ${tx({ org_id: org, name: b.name, slug: slugify(b.name), website: b.website || null, color: b.color, description: b.description, timezone })}`;
      for (const s of DEFAULT_SOURCES) await tx`insert into lead_sources (org_id, name) values (${org}, ${s})`;
      const COLORS = ["#64748B", "#0891B2", "#2563EB", "#4F46E5", "#7C3AED", "#9333EA", "#C026D3", "#DB2777", "#D97706"];
      for (const [position, p] of DEFAULT_PIPELINES.entries()) {
        const [{ id }] = await tx`insert into pipelines (org_id, name, position) values (${org}, ${p.name}, ${position}) returning id`;
        await tx`insert into pipeline_stages ${tx(p.stages.map((s, i) => ({ ...s, org_id: org, pipeline_id: id, position: i, color: s.kind === "won" ? "#16A34A" : s.kind === "lost" ? "#DC2626" : COLORS[i % COLORS.length] })))}`;
      }
      return org as string;
    });
    (await cookies()).set("crm_org", org, { httpOnly: true, sameSite: "lax", secure: appUrl().startsWith("https://"), path: "/", maxAge: 31536000 });
  } catch (e) {
    return { error: toMessage(e) };
  }
  redirect("/dashboard");
}
export async function acceptInvite(_: FormState, form: FormData): Promise<FormState> {
  const user = await getUser();
  if (!user) redirect("/login");
  const hash = createHash("sha256").update(String(form.get("token") ?? "")).digest("hex");
  try {
    const org = await withUser(user.id, async (tx) => (await tx`select app.accept_invitation(${hash}) as org`)[0].org as string);
    (await cookies()).set("crm_org", org, { httpOnly: true, sameSite: "lax", secure: appUrl().startsWith("https://"), path: "/", maxAge: 31536000 });
  } catch (e) {
    return { error: toMessage(e) };
  }
  redirect("/dashboard");
}
