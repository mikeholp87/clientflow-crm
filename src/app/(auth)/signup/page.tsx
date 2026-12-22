import type { Metadata } from "next";
import Link from "@/components/link";
import { signup } from "@/app/actions/auth";
import { AuthForm } from "@/components/auth-form";
import { AuthCard, AuthInput, authLink } from "@/components/auth-ui";
export const metadata: Metadata = { title: "Create an account" };
export default async function Signup({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const p = await searchParams;
  return <AuthCard title="Create an account" footer={<>Already have one? <Link className={authLink} href={`/login${p.next ? `?next=${encodeURIComponent(p.next)}` : ""}`}>Sign in</Link></>}>
    <AuthForm action={signup} submit="Create account"><input type="hidden" name="next" value={p.next ?? ""} /><AuthInput label="Name" name="full_name" autoComplete="name" autoFocus /><AuthInput label="Email" name="email" type="email" autoComplete="email" /><AuthInput label="Password (10 characters or more)" name="password" type="password" minLength={10} maxLength={72} autoComplete="new-password" /></AuthForm></AuthCard>;
}
