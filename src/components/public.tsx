"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { answerPublic, payPublic } from "@/app/actions/public";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export function Answer({ token, version, kind }: { token: string; version: number; kind: string }) {
  const router = useRouter(), [name, setName] = useState(""), [email, setEmail] = useState(""), [error, setError] = useState(""), [pending, start] = useTransition();
  const send = (yes: boolean) => start(async () => { const r = await answerPublic({ token, version, yes, name, email }); if (r.ok) router.refresh(); else setError(r.error); });
  return <form className="grid grid-cols-1 gap-3 rounded-lg border bg-card p-4 text-sm sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); send(true); }}>
    <p className="sm:col-span-2">Your name, email address and the time are recorded with your answer.</p>
    <label className="grid gap-1">Full name<Input required minLength={2} maxLength={200} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></label><label className="grid gap-1">Email<Input required type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
    {error && <p role="alert" className="text-destructive sm:col-span-2">{error}</p>}
    <div className="flex flex-wrap gap-2 sm:col-span-2"><Button type="submit" disabled={pending}>Accept {kind}</Button><Button type="button" variant="outline" disabled={pending} onClick={() => send(false)}>Decline</Button></div></form>;
}
export function Pay({ token, label }: { token: string; label: string }) {
  const [error, setError] = useState(""), [pending, start] = useTransition();
  return <div className="grid justify-items-start gap-2"><Button disabled={pending} onClick={() => start(async () => { const r = await payPublic(token); if (r && !r.ok) setError(r.error); })}>{pending ? "Opening" : label}</Button>{error && <p role="alert" className="text-sm text-destructive">{error}</p>}</div>;
}
