"use client";
import { columnVisibilityFeature, createColumnHelper, rowSelectionFeature, tableFeatures, useTable, type RowData, type RowSelectionState } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, Bookmark, Columns3, Trash2 } from "lucide-react";
import Link from "@/components/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { deleteView, savePreference, saveView } from "@/app/actions/crm";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Select } from "./form";
import { Empty } from "./ui";

const features = tableFeatures({ columnVisibilityFeature, rowSelectionFeature });
export type Column<T> = { id: string; header: string; cell: (row: T) => React.ReactNode; sort?: string; hidden?: boolean; numeric?: boolean };
export type Filter = { name: string; label: string; options?: { value: string; label: string }[]; type?: "date" };
export type SavedView = { id: string; name: string; query: string };

/** Filters, sorting and paging live in the URL and run on the server, so links and saved views reproduce a list exactly. */
export function useListParams() {
  const router = useRouter(), path = usePathname(), params = useSearchParams();
  const [pending, start] = useTransition();
  const set = (next: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    if (!("page" in next)) p.delete("page");
    for (const [k, v] of Object.entries(next)) if (v) p.set(k, v); else p.delete(k);
    start(() => router.replace(`${path}?${p}`, { scroll: false }));
  };
  return { params, set, pending, path };
}

function SearchBox({ placeholder }: { placeholder: string }) {
  const { params, set } = useListParams();
  const current = params.get("q") ?? "";
  const [q, setQ] = useState(current);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return <Input type="search" aria-label={placeholder} placeholder={placeholder} value={q} className="w-60 bg-card" onChange={(e) => { const v = e.target.value; setQ(v); clearTimeout(timer.current); timer.current = setTimeout(() => set({ q: v || null }), 300); }} />;
}

export function DataTable<T extends RowData & { id: string }>({ rows, columns, total, page, size, entity, search, filters = [], views = [], visibility, bulk, empty }: {
  rows: T[]; columns: Column<T>[]; total: number; page: number; size: number; entity?: "contacts" | "companies" | "deals" | "tasks"; search: string; filters?: Filter[]; views?: SavedView[];
  visibility?: Record<string, boolean>; bulk?: (ids: string[], clear: () => void) => React.ReactNode; empty: React.ReactNode;
}) {
  const { params, set, pending, path } = useListParams();
  const router = useRouter();
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [columnVisibility, setColumnVisibility] = useState<Record<string, boolean>>(() => ({ ...Object.fromEntries(columns.filter((c) => c.hidden).map((c) => [c.id, false])), ...visibility }));
  const [viewName, setViewName] = useState("");
  const defs = useMemo(() => {
    const h = createColumnHelper<typeof features, T>();
    return columns.map((c) => h.display({ id: c.id, header: c.header, cell: ({ row }) => c.cell(row.original) }));
  }, [columns]);
  const table = useTable({ features, data: rows, columns: defs, getRowId: (r) => r.id, state: { rowSelection, columnVisibility }, onRowSelectionChange: setRowSelection, onColumnVisibilityChange: setColumnVisibility });
  const selected = rows.filter((r) => rowSelection[r.id]).map((r) => r.id);
  const byId = Object.fromEntries(columns.map((c) => [c.id, c]));
  const filtered = [...params.keys()].some((k) => !["page", "size", "sort", "dir"].includes(k));
  const pages = Math.max(1, Math.ceil(total / size));
  const query = (() => { const p = new URLSearchParams(params); p.delete("page"); return p.toString(); })();

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchBox key={params.get("q") ? "q" : "none"} placeholder={search} />
        {filters.map((f) => f.type === "date"
          ? <label key={f.name} className="flex items-center gap-1.5 text-xs text-muted-foreground">{f.label}<Input type="date" className="w-36 bg-card" value={params.get(f.name) ?? ""} onChange={(e) => set({ [f.name]: e.target.value || null })} /></label>
          : <Select key={f.name} aria-label={f.label} className="w-auto max-w-44" value={params.get(f.name) ?? ""} onChange={(e) => set({ [f.name]: e.target.value || null })} options={[{ value: "", label: f.label }, ...f.options!]} />)}
        {filtered && <Button variant="ghost" size="sm" onClick={() => router.replace(path)}>Clear filters</Button>}
        <div className="ml-auto flex gap-2">
          {entity && (
            <Popover>
              <PopoverTrigger render={<Button variant="outline" size="sm" />}><Bookmark />Views</PopoverTrigger>
              <PopoverContent align="end" className="grid w-72 gap-2">
                {views.length === 0 && <p className="text-xs text-muted-foreground">Save the current filters and sorting to reuse them.</p>}
                {views.map((v) => <div key={v.id} className="flex items-center"><Link className="flex-1 truncate rounded px-1.5 py-1 text-sm hover:bg-muted" href={`${path}?${v.query}`}>{v.name}</Link>
                  <Button variant="ghost" size="icon-sm" aria-label={`Delete view ${v.name}`} onClick={async () => { const r = await deleteView({ id: v.id }); if (!r.ok) toast.error(r.error); }}><Trash2 /></Button></div>)}
                <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); const r = await saveView({ entity, name: viewName, query }); if (r.ok) { setViewName(""); toast.success("View saved"); } else toast.error(r.error); }}>
                  <Input aria-label="View name" placeholder="View name" value={viewName} onChange={(e) => setViewName(e.target.value)} /><Button size="sm" type="submit">Save</Button></form>
              </PopoverContent>
            </Popover>)}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="sm" />}><Columns3 />Columns</DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">{table.getAllLeafColumns().map((c) => (
              <DropdownMenuCheckboxItem key={c.id} checked={c.getIsVisible()} onCheckedChange={(on) => { const next = { ...columnVisibility, [c.id]: !!on }; setColumnVisibility(next); if (entity === "contacts") void savePreference({ key: "contact_columns", value: next }); }}>{byId[c.id].header}</DropdownMenuCheckboxItem>))}</DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {bulk && selected.length > 0 && <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-accent px-3 py-2 text-sm text-accent-foreground"><strong className="font-medium tabular-nums">{selected.length} selected</strong>{bulk(selected, () => setRowSelection({}))}</div>}
      <div className={cn("overflow-x-auto rounded-lg border bg-card transition-opacity", pending && "opacity-60")} aria-busy={pending}>
        {rows.length === 0 ? (filtered ? <Empty title="Nothing matches these filters" /> : empty) : (
          <table className="w-full text-sm">
            <thead className="border-b text-left text-xs text-muted-foreground"><tr>
              {bulk && <th className="w-9 pl-3"><input type="checkbox" aria-label="Select all on this page" className="size-3.5 accent-primary align-middle" checked={table.getIsAllRowsSelected()} onChange={table.getToggleAllRowsSelectedHandler()} /></th>}
              {table.getVisibleLeafColumns().map(({ id }) => { const c = byId[id], active = c.sort && params.get("sort") === c.sort, dir = params.get("dir") === "asc" ? "asc" : "desc"; return (
                <th key={id} scope="col" aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined} className={cn("h-9 px-3 font-medium whitespace-nowrap", c.numeric && "text-right")}>
                  {c.sort ? <button type="button" className="inline-flex items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring" onClick={() => set({ sort: c.sort!, dir: active && dir === "asc" ? "desc" : "asc" })}>{c.header}{active && (dir === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}</button> : c.header}</th>); })}
            </tr></thead>
            <tbody>{table.getRowModel().rows.map((r) => (
              <tr key={r.id} className={cn("border-b last:border-0 hover:bg-muted/50", rowSelection[r.id] && "bg-accent/50")}>
                {bulk && <td className="pl-3"><input type="checkbox" aria-label="Select row" className="size-3.5 accent-primary align-middle" checked={r.getIsSelected()} onChange={r.getToggleSelectedHandler()} /></td>}
                {r.getVisibleCells().map((c) => <td key={c.id} className={cn("h-10 max-w-64 truncate px-3 whitespace-nowrap", byId[c.column.id].numeric && "text-right tabular-nums")}><table.FlexRender cell={c} /></td>)}
              </tr>))}</tbody>
          </table>)}
      </div>
      {total > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span className="tabular-nums">{((page - 1) * size + 1).toLocaleString("en-US")} to {Math.min(page * size, total).toLocaleString("en-US")} of {total.toLocaleString("en-US")}</span>
          <Select aria-label="Rows per page" className="w-auto" value={String(size)} onChange={(e) => set({ size: e.target.value })} options={[25, 50, 100].map((n) => ({ value: String(n), label: `${n} per page` }))} />
          <div className="ml-auto flex gap-2"><Button variant="outline" size="sm" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}>Previous</Button><Button variant="outline" size="sm" disabled={page >= pages} onClick={() => set({ page: String(page + 1) })}>Next</Button></div>
        </div>)}
    </div>
  );
}
