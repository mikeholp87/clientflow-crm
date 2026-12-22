"use client";
import Papa from "papaparse";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import * as A from "@/app/actions/crm";
import { Button } from "@/components/ui/button";
import { detectMapping, detectSource, IMPORT_LABELS } from "@/lib/import-fields";
import { date } from "@/lib/format";
import type { ImportRecord } from "@/server/crm/imports";
import { useApp } from "./app-context";
import { ActionButton, named, Select } from "./form";
import { Page, Panel } from "./ui";

type Preview = Extract<Awaited<ReturnType<typeof A.previewImport>>, { ok: true }>["data"];
type Source = "csv" | "hubspot" | "highlevel" | "google";
const SOURCES = { csv: "Generic CSV", hubspot: "HubSpot", highlevel: "HighLevel", google: "Google Contacts" };
const MODES = { fill_empty: "Fill empty fields only", skip: "Skip existing contacts", overwrite: "Overwrite with file values" };
const CHUNK = 500, MAX_BYTES = 50 * 1024 * 1024;

export function ImportWizard({ history, current }: { history: ImportRecord[]; current: ImportRecord | null }) {
  const { ctx } = useApp();
  const router = useRouter();
  const [business, setBusiness] = useState(ctx.businessId ?? ctx.businesses[0]?.id ?? "");
  const [file, setFile] = useState<{ id: string; name: string; headers: string[]; sample: Record<string, string>[]; rows: number } | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<keyof typeof MODES>("fill_empty");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const running = current && ["queued", "running", "rolling_back"].includes(current.status);
  useEffect(() => { if (!running) return; const t = setInterval(() => router.refresh(), 1500); return () => clearInterval(t); }, [running, router]);

  /** Parses in a worker and uploads in chunks, pausing the parser while each chunk is saved. */
  const read = (f: File) => {
    setError(""); setPreview(null); setFile(null);
    if (f.size > MAX_BYTES) return setError("Files can be up to 50 MB. Split this one and import the parts.");
    setBusy("Reading file");
    let id = "", rows = 0, headers: string[] = [];
    const sample: Record<string, string>[] = [];
    const fail = (m: string) => { setError(m); setBusy(""); };
    Papa.parse<Record<string, string>>(f, {
      header: true, skipEmptyLines: "greedy", chunkSize: 256 * 1024, transformHeader: (h, i) => h.trim().slice(0, 200) || `Column ${i + 1}`,
      chunk: (res, parser) => {
        parser.pause();
        void (async () => {
          try {
            if (!id) {
              headers = res.meta.fields ?? [];
              const r = await A.startImport({ filename: f.name, headers, source: detectSource(headers) as Source, business_id: business });
              if (!r.ok) { parser.abort(); return fail(r.error); }
              id = r.data; sample.push(...res.data.slice(0, 3));
            }
            for (let i = 0; i < res.data.length; i += CHUNK) {
              const part = res.data.slice(i, i + CHUNK).map((row) => Object.fromEntries(headers.map((h) => [h, String(row[h] ?? "").slice(0, 20000)])));
              const r = await A.addImportRows({ id, start: rows + 1, rows: part });
              if (!r.ok) { parser.abort(); return fail(r.error); }
              rows += part.length; setBusy(`Uploaded ${rows.toLocaleString("en-US")} rows`);
            }
            parser.resume();
          } catch { parser.abort(); fail("Upload was interrupted. Choose the file again."); }
        })();
      },
      complete: (res) => { if (res?.meta?.aborted) return; if (!rows) return fail("This file has no data rows."); setFile({ id, name: f.name, headers, sample, rows }); setMapping(detectMapping(headers)); setBusy(""); },
      error: () => fail("This file could not be read as CSV."),
    });
  };
  const check = async () => { setBusy("Checking rows"); setError(""); const r = await A.previewImport({ id: file!.id, mapping }); setBusy(""); if (r.ok) setPreview(r.data); else setError(r.error); };
  const run = async () => { setBusy("Starting"); const r = await A.confirmImport({ id: file!.id, mapping, duplicate_mode: mode }); setBusy(""); if (r.ok) { const id = file!.id; setFile(null); setPreview(null); router.push(`/contacts/import?id=${id}`); } else setError(r.error); };
  return (
    <Page title="Import contacts"><div className="grid max-w-4xl gap-4">
      {current && <Panel title={current.filename}><div className="grid gap-3 text-sm" role="status">
        <p>{running ? `${current.status === "rolling_back" ? "Rolling back" : "Importing"}. You can leave this page.` : `Import ${current.status.replace("_", " ")}.`} {current.created_count} created, {current.updated_count} updated, {current.skipped_count} skipped, {current.failed_count} failed of {current.total}.</p>
        {running && <progress className="w-full accent-primary" aria-label="Import progress" max={current.total} value={current.created_count + current.updated_count + current.skipped_count + current.failed_count} />}
        {current.error && <p className="text-destructive">{current.error}</p>}
        {!running && <div className="flex gap-2">{current.failed_count + current.skipped_count > 0 && <Button size="sm" variant="outline" nativeButton={false} render={<a href={`/api/imports/${current.id}/errors`} download />}>Download issues</Button>}{current.status === "completed" && <ActionButton size="sm" variant="outline" confirm="Roll back this import? Contacts it created are archived and values it changed are restored. Contacts you edited since, or that have deals, are kept." run={() => A.rollbackImport({ id: current.id })}>Roll back</ActionButton>}</div>}</div></Panel>}
      <Panel title="1. Choose a file"><div className="grid gap-3 text-sm">
        <label className="flex items-center gap-2">Add contacts to<Select className="w-60" value={business} disabled={!!file} onChange={(e) => setBusiness(e.target.value)} options={named(ctx.businesses)} /></label>
        <input type="file" accept=".csv,text/csv" aria-label="CSV file" disabled={!!busy || !business} onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); }} />
        <p className="text-muted-foreground">CSV from HubSpot, HighLevel, Google Contacts, or any spreadsheet. The first row must contain column names.</p>{busy && <p role="status">{busy}</p>}{error && <p role="alert" className="text-destructive">{error}</p>}</div></Panel>
      {file && <Panel title="2. Match columns"><p className="mb-3 text-sm text-muted-foreground">{file.rows.toLocaleString("en-US")} rows. Detected format: {SOURCES[detectSource(file.headers) as Source]}.</p>
        <div className="overflow-x-auto"><table className="w-full text-sm"><thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1.5 font-medium">Column</th><th className="font-medium">Example</th><th className="font-medium">Import as</th></tr></thead><tbody>{file.headers.map((h) => <tr key={h} className="border-t"><td className="py-1.5 pr-3">{h}</td><td className="max-w-56 truncate pr-3 text-muted-foreground">{file.sample.map((r) => r[h]).find(Boolean) ?? "Empty"}</td>
          <td><Select aria-label={`Import ${h} as`} value={mapping[h] ?? ""} onChange={(e) => { setPreview(null); const v = e.target.value, m = Object.fromEntries(Object.entries(mapping).filter(([k, x]) => k !== h && x !== v)); setMapping(v ? { ...m, [h]: v } : m); }} options={[{ value: "", label: "Do not import" }, ...Object.entries(IMPORT_LABELS).map(([value, label]) => ({ value, label }))]} /></td></tr>)}</tbody></table></div>
        <Button className="mt-3" size="sm" disabled={!!busy} onClick={() => void check()}>Check rows</Button></Panel>}
      {preview && <Panel title="3. Review and import"><div className="grid gap-3 text-sm">
        <p>About <strong>{preview.create}</strong> new contacts. <strong>{preview.existing}</strong> match contacts you already have by email, <strong>{preview.inFile}</strong> repeat within the file, and <strong>{preview.failed}</strong> cannot be imported.</p>
        {preview.errors.length > 0 && <ul className="text-muted-foreground">{preview.errors.map((e) => <li key={e.row}>Row {e.row}: {e.error}</li>)}</ul>}
        <label className="flex items-center gap-2">When a contact already exists<Select className="w-60" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)} options={Object.entries(MODES).map(([value, label]) => ({ value, label }))} /></label>
        {mode === "overwrite" && <p className="text-warning">Existing values are replaced, unless the file has a last-updated column showing it is older than your CRM data.</p>}
        <p className="text-muted-foreground">Matching uses email or the source system&apos;s record ID, never names. Imported contacts start with unknown email consent.</p><div><Button disabled={!!busy || preview.valid === 0} onClick={() => void run()}>Import {preview.valid} rows</Button></div></div></Panel>}
      {history.length > 0 && <Panel title="Import history"><ul className="divide-y text-sm">{history.map((h) => <li key={h.id} className="flex flex-wrap items-center gap-3 py-2"><Link className="min-w-0 flex-1 truncate font-medium hover:underline" href={`/contacts/import?id=${h.id}`}>{h.filename}</Link><span className="text-muted-foreground">{h.status.replace("_", " ")}</span><span className="tabular-nums">{h.created_count} created</span><span className="text-muted-foreground">{date(h.created_at, ctx.timezone, true)}</span></li>)}</ul></Panel>}
    </div></Page>
  );
}

export type MergeSide = Record<string, unknown> & { id: string; full_name: string; emails: string[]; phones: string[]; counts: Record<string, number> };
const FIELDS = { first_name: "First name", last_name: "Last name", company_id: "Company", job_title: "Job title", website: "Website", linkedin_url: "LinkedIn", country: "Country", city: "City", timezone: "Time zone", language: "Language", owner_id: "Owner", source_id: "Lead source", lifecycle_stage: "Lifecycle stage", lead_status: "Lead status" };
export function MergePreview({ a, b }: { a: MergeSide; b: MergeSide }) {
  const router = useRouter();
  const [flip, setFlip] = useState(false);
  const [survivor, duplicate] = flip ? [b, a] : [a, b];
  const [chosen, setChosen] = useState<Record<string, "survivor" | "duplicate">>({});
  const text = (s: MergeSide, k: string) => String(s[`${k}_label`] ?? s[k] ?? "");
  const rows = Object.entries(FIELDS).filter(([k]) => text(a, k) || text(b, k));
  return (
    <Page title="Merge contacts"><div className="grid max-w-4xl gap-4">
      <p className="text-sm">Everything from <strong>{duplicate.full_name || duplicate.emails[0]}</strong> moves into <strong>{survivor.full_name || survivor.emails[0]}</strong>: emails, phones, deals, tasks, notes, activity and tags. An opt-out on either record is kept. The duplicate is archived, and the merge is recorded in the audit log. There is no one-click undo. <button type="button" className="text-primary hover:underline" onClick={() => { setFlip(!flip); setChosen({}); }}>Keep the other record instead</button></p>
      <div className="overflow-x-auto rounded-lg border bg-card"><table className="w-full text-sm"><thead className="border-b text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2 font-medium">Field</th><th className="font-medium">Keeping</th><th className="font-medium">Duplicate</th></tr></thead><tbody>
        {rows.map(([k, label]) => { const s = text(survivor, k), d = text(duplicate, k), pick = chosen[k] ?? (s ? "survivor" : "duplicate"); return <tr key={k} className="border-b"><th scope="row" className="px-3 py-2 text-left font-normal text-muted-foreground">{label}</th>{([["survivor", s], ["duplicate", d]] as const).map(([side, v]) => <td key={side} className="py-2 pr-3">{v ? s && d && s !== d ? <label className="flex items-center gap-2"><input type="radio" name={k} className="accent-primary" checked={pick === side} onChange={() => setChosen({ ...chosen, [k]: side })} />{v}</label> : v : <span className="text-muted-foreground">Empty</span>}</td>)}</tr>; })}
        {(["emails", "phones"] as const).map((k) => <tr key={k} className="border-b"><th scope="row" className="px-3 py-2 text-left font-normal text-muted-foreground">{k === "emails" ? "Emails" : "Phones"} (all kept)</th><td>{survivor[k].join(", ")}</td><td>{duplicate[k].join(", ")}</td></tr>)}
        {["deals", "tasks", "notes", "activities"].map((k) => <tr key={k} className="border-b last:border-0"><th scope="row" className="px-3 py-2 text-left font-normal text-muted-foreground capitalize">{k} (all kept)</th><td className="tabular-nums">{survivor.counts[k]}</td><td className="tabular-nums">{duplicate.counts[k]}</td></tr>)}</tbody></table></div>
      <div className="flex gap-2"><ActionButton confirm="Merge these two contacts?" run={async () => { const r = await A.mergeContacts({ survivor: survivor.id, duplicate: duplicate.id, chosen }); if (r.ok) { toast.success("Contacts merged"); router.push(`/contacts/${survivor.id}`); } return r; }}>Merge contacts</ActionButton><Button variant="outline" onClick={() => router.back()}>Cancel</Button></div>
    </div></Page>
  );
}
