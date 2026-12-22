"use client";
import { useRouter } from "next/navigation";
import { RecordForm } from "./form";
import { Panel } from "./ui";
export function MergeWith({ contact }: { contact: string }) {
  const router = useRouter();
  return <Panel title="Merge with a specific contact"><RecordForm defaults={{ other: "" }} submitLabel="Compare" fields={[{ name: "other", label: "Other contact", type: "contact" }]}
    submit={async (v: { other: string }) => { if (!v.other || v.other === contact) return { ok: false, error: "Choose a different contact" }; router.push(`/contacts/merge?a=${contact}&b=${v.other}`); return { ok: true, data: undefined }; }} /></Panel>;
}
