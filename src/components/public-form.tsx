"use client";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { countView, submitPublic } from "@/app/actions/public";
import { selectClass } from "@/components/crm/select-class";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { optedOut, pageVisit, type FormField } from "@/lib/forms";

type Shown = { id: string; title: string; intro: string; fields: FormField[]; button: string; thanks: string };
const TYPE: Record<string, [string, string]> = { email: ["email", "email"], phone: ["tel", "tel"], name: ["text", "name"], company: ["text", "organization"], website: ["text", "url"] };

/** The form a visitor fills in. In the editor it is shown as a preview that cannot be sent. */
export function PublicForm({ form, page = null, preview }: { form: Shown; page?: string | null; preview?: boolean }) {
  const uid = useId(), [errors, setErrors] = useState<Record<string, string>>({}), [error, setError] = useState(""), [done, setDone] = useState(false), [pending, start] = useTransition();
  const visits = useRef<unknown>(null), box = useRef<HTMLDivElement>(null), key = useRef("");
  useEffect(() => {
    if (preview) return;
    if (window.parent === window) { visits.current = pageVisit(); return; }
    // Inside someone else's page: report the height, and take visit details only from that page.
    const hear = (e: MessageEvent) => { if (e.source === window.parent && e.data?.automojic === "visits" && !optedOut()) visits.current = e.data.visits; };
    const size = new ResizeObserver(() => window.parent.postMessage({ automojic: "height", height: Math.ceil(box.current?.getBoundingClientRect().height ?? 0) + 8 }, "*"));
    window.addEventListener("message", hear); if (box.current) size.observe(box.current);
    return () => { window.removeEventListener("message", hear); size.disconnect(); };
  }, [preview]);
  const send = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); if (preview) return;
    const f = new FormData(e.currentTarget), answers = Object.fromEntries(form.fields.map((x) => [x.key, ["consent", "checkbox"].includes(x.kind) ? f.get(x.key) === "on" : String(f.get(x.key) ?? "")]));
    key.current ||= crypto.randomUUID(); // the same key on a retry, so one press can never make two submissions
    start(async () => {
      setError(""); setErrors({});
      try {
        const r = await submitPublic({ form: form.id, key: key.current, page, answers, visits: visits.current, trap: String(f.get("fax_number") ?? "") });
        if (r.ok) setDone(true); else { setError(r.error); setErrors(r.fields ?? {}); }
      } catch { setError("Could not reach the server. Your answers are still here. Try again."); }
    });
  };
  return <div ref={box} className="grid grid-cols-1 gap-4">
    {(form.title || form.intro) && <header className="grid gap-1">{form.title && <h2 className="text-xl font-semibold tracking-tight text-balance">{form.title}</h2>}{form.intro && <p className="text-sm whitespace-pre-wrap text-muted-foreground">{form.intro}</p>}</header>}
    {done ? <p role="status" className="rounded-lg border bg-muted p-4 text-sm whitespace-pre-wrap">{form.thanks}</p> : <form onSubmit={send} noValidate className="grid grid-cols-1 gap-4">
      {form.fields.map((f) => {
        const id = `${uid}-${f.key}`, bad = errors[f.key], common = { id, name: f.key, required: f.required, "aria-invalid": !!bad, "aria-describedby": bad ? `${id}-e` : undefined }, mark = f.required && <span aria-hidden className="text-destructive">*</span>;
        return <div key={f.key} className="grid grid-cols-1 gap-1.5 text-sm">
          {f.kind === "consent" || f.kind === "checkbox" ? <label className="flex items-start gap-2"><input {...common} type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" /><span>{f.label}{mark}</span></label>
            : <><label htmlFor={id} className="font-medium">{f.label}{mark}</label>{f.options.length ? <select {...common} className={selectClass} defaultValue=""><option value="">Choose</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select>
              : f.kind === "textarea" || f.kind === "description" ? <Textarea {...common} rows={4} maxLength={5000} /> : <Input {...common} type={TYPE[f.kind]?.[0] ?? "text"} autoComplete={TYPE[f.kind]?.[1]} maxLength={254} />}</>}
          {bad && <p id={`${id}-e`} className="text-xs text-destructive">{bad}</p>}</div>;
      })}
      <div aria-hidden className="absolute -left-[9999px]"><label>Leave this empty<input name="fax_number" tabIndex={-1} autoComplete="off" /></label></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div><Button type="submit" disabled={pending || preview}>{pending ? "Sending" : form.button}</Button></div></form>}
  </div>;
}
/** Counts the visit without identifying anyone. */
export function CountView({ page }: { page: string }) { useEffect(() => { void countView(page); }, [page]); return null; }
