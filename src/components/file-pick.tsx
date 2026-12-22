"use client";
import { fileSize } from "@/lib/format";
export function FilePick({ files, onChange }: { files: File[]; onChange: (f: File[]) => void }) {
  return <div className="grid gap-1.5 text-sm"><label className="grid justify-items-start gap-1.5"><span className="font-medium">Files</span><input type="file" multiple className="max-w-full text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1" onChange={(e) => { onChange([...files, ...(e.target.files ?? [])].slice(0, 5)); e.target.value = ""; }} /></label>
    <p className="text-xs text-muted-foreground">Up to five files of 4 MB each.</p>
    {files.length > 0 && <ul className="grid gap-1">{files.map((f, i) => <li key={i} className="flex items-center gap-2"><span className="truncate">{f.name}</span><span className="text-muted-foreground">{fileSize(f.size)}</span><button type="button" className="text-primary hover:underline" onClick={() => onChange(files.filter((_, j) => j !== i))}>Remove<span className="sr-only"> {f.name}</span></button></li>)}</ul>}</div>;
}
/** Sends the files one by one and says which did not arrive. */
export async function upload(to: string, files: File[], fields: Record<string, string>): Promise<string | null> {
  const failed: string[] = [];
  for (const f of files) {
    const d = new FormData(); d.set("file", f); for (const [k, v] of Object.entries(fields)) d.set(k, v);
    const r = await fetch(to, { method: "POST", body: d }).catch(() => null);
    if (!r?.ok) failed.push(`${f.name}: ${((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "it could not be uploaded."}`);
  }
  return failed.length ? `Not attached: ${failed.join(" ")}` : null;
}
