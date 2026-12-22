import type { Metadata } from "next";
import Link from "@/components/link";
import { login } from "@/app/actions/auth";
import { AuthForm } from "@/components/auth-form";
import { AuthCard, AuthInput, authLink } from "@/components/auth-ui";
export const metadata: Metadata = { title: "Sign in" };
export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const p = await searchParams;
  return <AuthCard title="Sign in" footer={<div className="flex justify-between"><Link className={authLink} href={`/signup${p.next ? `?next=${encodeURIComponent(p.next)}` : ""}`}>Create an account</Link><Link className={authLink} href="/forgot-password">Forgot password?</Link></div>}>
    {p.error && <p role="alert" className="mb-4 text-sm text-destructive">That link is invalid or has expired.</p>}
    <AuthForm action={login} submit="Sign in"><input type="hidden" name="next" value={p.next ?? ""} /><AuthInput label="Email" name="email" type="email" autoComplete="email" autoFocus /><AuthInput label="Password" name="password" type="password" autoComplete="current-password" /></AuthForm></AuthCard>;
}
