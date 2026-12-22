"use client";
import { useQuery } from "@tanstack/react-query";
import { X } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { Controller, useForm, type Control, type FieldValues } from "react-hook-form";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import type { Result } from "@/server/action";
import type { SearchHit } from "@/server/crm/records";
import { cn } from "@/lib/utils";
import { selectClass } from "./select-class";

export type Field = {
  name: string; label: string; wide?: boolean; hint?: string; required?: boolean; placeholder?: string;
  type?: "text" | "email" | "number" | "date" | "datetime-local" | "color" | "textarea" | "select" | "checkbox" | "checks" | "list" | "contact" | "company";
  options?: { value: string; label: string }[]; list?: string[];
};
export const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));
export const named = (o: { id: string; name: string }[], blank?: string) => [...(blank ? [{ value: "", label: blank }] : []), ...o.map((x) => ({ value: x.id, label: x.name }))];


export function Select({ options, className, ...props }: { options: { value: string; label: string }[] } & React.ComponentProps<"select">) {
  return <select className={cn(selectClass, className)} {...props}>{options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
}

/** Searches records on the server as you type. The value is an id; the label is kept alongside for display. */
function RecordPicker({ kind, value, label, onChange, id }: { kind: "contact" | "company"; id: string; value: string; label?: string; onChange: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState(label ?? "");
  const { data = [], isFetching, isError } = useQuery<SearchHit[]>({
    queryKey: ["pick", kind, q], enabled: open && q.trim().length > 1,
    queryFn: async ({ signal }) => {
      const r = await fetch(`/api/search?kinds=${kind}&q=${encodeURIComponent(q)}`, { signal });
      if (!r.ok) throw new Error("Search failed");
      return r.json();
    },
  });
  return (
    <div className="flex gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger id={id} type="button" className={cn(selectClass, "flex-1 truncate text-left", !value && "text-muted-foreground")}>
          {value ? picked || "Selected" : `Search ${kind === "contact" ? "contacts" : "companies"}`}
        </PopoverTrigger>
        <PopoverContent className="w-72 p-0" align="start">
          <Command shouldFilter={false}>
            <CommandInput value={q} onValueChange={setQ} placeholder={kind === "contact" ? "Name or email" : "Name or domain"} />
            <CommandList>
              <CommandEmpty>{isError ? "Search failed. Try again." : q.trim().length < 2 ? "Type at least 2 characters" : isFetching ? "Searching" : "No matches"}</CommandEmpty>
              {data.map((h) => (
                <CommandItem key={h.id} value={h.id} onSelect={() => { onChange(h.id); setPicked(h.title); setOpen(false); }}>
                  <span className="truncate">{h.title}</span><span className="ml-auto truncate text-xs text-muted-foreground">{h.detail}</span>
                </CommandItem>
              ))}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value && <Button type="button" variant="ghost" size="icon-sm" aria-label={`Clear ${kind}`} onClick={() => { onChange(""); setPicked(""); }}><X /></Button>}
    </div>
  );
}

function FieldInput({ f, id, control, labels, error }: { f: Field; id: string; control: Control<FieldValues>; labels: Record<string, string | null | undefined>; error?: string }) {
  return (
    <Controller name={f.name} control={control} render={({ field }) => {
      const common = { id, "aria-invalid": !!error, "aria-describedby": error ? `${id}-e` : undefined, required: f.required };
      switch (f.type) {
        case "textarea": return <Textarea {...common} {...field} rows={4} placeholder={f.placeholder} />;
        case "select": return <Select {...common} {...field} options={f.options ?? []} />;
        case "checkbox": return <input {...common} type="checkbox" className="size-4 accent-primary" checked={!!field.value} onChange={(e) => field.onChange(e.target.checked)} onBlur={field.onBlur} ref={field.ref} />;
        case "contact": case "company": return <RecordPicker kind={f.type} id={id} value={field.value ?? ""} label={labels[f.name] ?? undefined} onChange={field.onChange} />;
        case "checks": return (
          <div role="group" aria-labelledby={`${id}-l`} className="flex flex-wrap gap-x-4 gap-y-1.5">
            {(f.options ?? []).map((o) => (
              <label key={o.value} className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" className="size-3.5 accent-primary" checked={(field.value as string[]).includes(o.value)}
                  onChange={(e) => field.onChange(e.target.checked ? [...field.value, o.value] : field.value.filter((v: string) => v !== o.value))} />{o.label}
              </label>
            ))}
          </div>);
        // One value per line; the first line is the primary one.
        case "list": return <Textarea {...common} rows={2} placeholder={f.placeholder} value={(field.value as string[]).join("\n")} onBlur={field.onBlur} ref={field.ref} onChange={(e) => field.onChange(e.target.value.split("\n"))} />;
        default: return <><Input {...common} {...field} type={f.type ?? "text"} placeholder={f.placeholder} list={f.list ? `${id}-list` : undefined} className={f.type === "color" ? "w-16 p-1" : undefined} />
          {f.list && <datalist id={`${id}-list`}>{f.list.map((o) => <option key={o} value={o} />)}</datalist>}</>;
      }
    }} />
  );
}

export function RecordForm<T>({ fields, defaults, labels = {}, submit, submitLabel = "Save", onDone, success, onChange }: {
  fields: Field[] | ((values: FieldValues) => Field[]); defaults: FieldValues; labels?: Record<string, string | null | undefined>;
  submit: (values: never) => Promise<Result<T>>; submitLabel?: string; success?: string; onDone?: (data: T) => void;
  onChange?: (values: FieldValues, set: (name: string, value: unknown) => void) => void;
}) {
  const uid = useId();
  const form = useForm({ defaultValues: defaults });
  const [pending, start] = useTransition();
  // eslint-disable-next-line react-hooks/incompatible-library -- watch() is needed because fields depend on current values
  const values = form.watch();
  const list = typeof fields === "function" ? fields(values) : fields;
  const lists = list.filter((f) => f.type === "list").map((f) => f.name);
  const onSubmit = form.handleSubmit((v) => start(async () => {
    const clean = { ...v, ...Object.fromEntries(lists.map((n) => [n, (v[n] as string[]).map((x) => x.trim()).filter(Boolean)])) };
    let r: Result<T>;
    try { r = await submit(clean as never); } catch { r = { ok: false, error: "Could not reach the server. Your changes are still here." }; }
    if (r.ok) { if (success) toast.success(success); onDone?.(r.data); return; }
    for (const [k, m] of Object.entries(r.fields ?? {})) {
      const name = k.replace(/^input\./, "").replace(/\.\d+$/, "");
      form.setError(list.some((f) => f.name === name) ? name : "root", { message: m });
    }
    if (!r.fields) form.setError("root", { message: r.error });
  }));
  return (
    <form onSubmit={onSubmit} onChange={() => onChange?.(form.getValues(), form.setValue)} noValidate className="grid gap-4">
      <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
        {list.map((f) => {
          const id = `${uid}-${f.name}`, error = f.name.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], form.formState.errors) as { message?: string } | undefined;
          return (
            <div key={f.name} className={cn("grid content-start gap-1.5", (f.wide || f.type === "textarea" || f.type === "checks") && "sm:col-span-2")}>
              <Label id={`${id}-l`} htmlFor={f.type === "checks" ? undefined : id}>{f.label}{f.required && <span className="text-destructive" aria-hidden>*</span>}</Label>
              <FieldInput f={f} id={id} control={form.control} labels={labels} error={error?.message} />
              {error?.message ? <p id={`${id}-e`} role="alert" className="text-xs text-destructive">{error.message}</p> : f.hint && <p className="text-xs text-muted-foreground">{f.hint}</p>}
            </div>
          );
        })}
      </div>
      {form.formState.errors.root && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">{form.formState.errors.root.message}</p>}
      <div className="flex justify-end"><Button type="submit" disabled={pending}>{pending ? "Saving" : submitLabel}</Button></div>
    </form>
  );
}

export function FormDialog({ title, open, onOpenChange, children }: { title: string; open: boolean; onOpenChange: (o: boolean) => void; children: React.ReactNode }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
        {open && children}
      </DialogContent>
    </Dialog>
  );
}

/** Runs a server action from a button with pending state, optional inline confirmation and error toast. */
export function ActionButton<T>({ run, confirm, success, children, onDone, ...props }: { run: () => Promise<Result<T>>; confirm?: string; success?: string; onDone?: (data: T) => void } & Omit<React.ComponentProps<typeof Button>, "onClick">) {
  const [pending, start] = useTransition();
  const [asking, setAsking] = useState(false);
  const go = () => start(async () => {
    try {
      const r = await run();
      if (r.ok) { if (success) toast.success(success); onDone?.(r.data); } else toast.error(r.error);
    } catch { toast.error("Could not reach the server. Try again."); }
    setAsking(false);
  });
  return (
    <>
      <Button {...props} disabled={pending || props.disabled} onClick={() => (confirm ? setAsking(true) : go())}>{children}</Button>
      {confirm && (
        <Dialog open={asking} onOpenChange={setAsking}>
          <DialogContent>
            <DialogHeader><DialogTitle>Are you sure?</DialogTitle></DialogHeader>
            <p className="text-sm text-muted-foreground">{confirm}</p>
            <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setAsking(false)}>Cancel</Button><Button onClick={go} disabled={pending}>Confirm</Button></div>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
