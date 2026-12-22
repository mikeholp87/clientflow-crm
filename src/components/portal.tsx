"use client";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { openTicket, replyTicket } from "@/app/actions/portal";
import { FilePick, upload } from "@/components/file-pick";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

/** Opens a request, or answers one when a ticket is given. */
export function PortalMessage({ access, ticket }: { access: string; ticket?: string }) {
  const router = useRouter(), form = useRef<HTMLFormElement>(null), key = useRef(""), [files, setFiles] = useState<File[]>([]), [error, setError] = useState(""), [pending, start] = useTransition();
  const send = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const f = new FormData(e.currentTarget), body = String(f.get("body")); key.current ||= crypto.randomUUID();
    start(async () => {
      setError("");
      const r = ticket ? await replyTicket({ access, ticket, body }) : await openTicket({ access, key: key.current, subject: String(f.get("subject")), body });
      if (!r.ok) return setError(r.error);
      const failed = await upload("/api/portal/files", files, { access, message_id: r.data.message });
      form.current?.reset(); setFiles([]); key.current = "";
      if (failed) setError(`Your message was sent. ${failed}`);
      if (!ticket && "ticket" in r.data) router.push(`/portal/${access}/tickets/${r.data.ticket}`); else router.refresh();
    });
  };
  return <form ref={form} onSubmit={send} className="grid grid-cols-1 gap-3 rounded-lg border bg-card p-4 text-sm">
    {!ticket && <label className="grid gap-1.5 font-medium">Subject<Input name="subject" required maxLength={300} /></label>}
    <label className="grid gap-1.5 font-medium">{ticket ? "Reply" : "How can we help?"}<Textarea name="body" required rows={5} maxLength={20000} /></label>
    <FilePick files={files} onChange={setFiles} />
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <div><Button type="submit" disabled={pending}>{pending ? "Sending" : ticket ? "Send reply" : "Send request"}</Button></div></form>;
}
