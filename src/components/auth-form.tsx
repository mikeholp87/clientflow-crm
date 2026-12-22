"use client";
import { useActionState } from "react";
import type { FormState } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";

export function AuthForm({ action, submit, children }: { action: (s: FormState, f: FormData) => Promise<FormState>; submit: string; children?: React.ReactNode }) {
  const [state, run, pending] = useActionState(action, undefined);
  if (state?.message) return <p role="status" className="text-sm">{state.message}</p>;
  return (
    <form action={run} className="grid gap-4">{children}
      {state?.error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{state.error}</p>}
      <Button type="submit" disabled={pending} size="lg">{pending ? "One moment" : submit}</Button></form>
  );
}
