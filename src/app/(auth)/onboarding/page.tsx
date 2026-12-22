import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { createWorkspace, logout } from "@/app/actions/auth";
import { AuthForm } from "@/components/auth-form";
import { AuthCard, AuthInput } from "@/components/auth-ui";
import { selectClass } from "@/components/crm/select-class";
import { INITIAL_BUSINESSES, TIMEZONES } from "@/lib/constants";
import { getContext, getUser } from "@/server/context";
export const metadata: Metadata = { title: "Set up your workspace" };
export default async function Onboarding() {
  if (!(await getUser())) redirect("/login");
  if (await getContext()) redirect("/dashboard");
  return <AuthCard title="Set up your workspace" footer={<form action={logout}><button className="hover:underline">Sign out</button></form>}>
    <AuthForm action={createWorkspace} submit="Create workspace"><AuthInput label="Organization name" name="name" maxLength={120} autoFocus />
      <label className="grid gap-1.5 text-sm font-medium">Your time zone<select name="timezone" className={selectClass} defaultValue="America/New_York">{TIMEZONES.map((t) => <option key={t}>{t}</option>)}</select></label>
      <fieldset className="grid gap-2 text-sm"><legend className="mb-2 font-medium">Businesses to manage</legend>{INITIAL_BUSINESSES.map((b) => <label key={b.name} className="flex items-start gap-2"><input type="checkbox" name="business" value={b.name} defaultChecked className="mt-0.5 size-4 accent-primary" /><span>{b.name}<span className="block text-xs text-muted-foreground">{b.description}</span></span></label>)}</fieldset>
      <AuthInput label="Another business (optional)" name="custom_business" required={false} maxLength={120} /></AuthForm></AuthCard>;
}
