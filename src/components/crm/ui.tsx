import Link from "@/components/link";
import { cn } from "@/lib/utils";

export function Page({ title, actions, children, count }: { title: string; count?: number; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mx-auto grid max-w-[1500px] grid-cols-1 gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {count !== undefined && <span className="text-sm text-muted-foreground tabular-nums">{count.toLocaleString("en-US")}</span>}<div className="ml-auto flex flex-wrap gap-2">{actions}</div></div>
      {children}
    </div>
  );
}
export function Panel({ title, actions, children, className }: { title?: string; actions?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <section className={cn("rounded-lg border bg-card", className)}>{title && <div className="flex min-h-11 items-center justify-between gap-2 border-b px-4 py-1.5"><h2 className="text-sm font-medium">{title}</h2>{actions}</div>}<div className="p-4">{children}</div></section>;
}
export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="grid justify-items-center gap-2 px-4 py-10 text-center"><p className="text-sm font-medium">{title}</p>{children && <div className="max-w-md text-sm text-muted-foreground">{children}</div>}</div>;
}
export function Pill({ children, color, className }: { children: React.ReactNode; color?: string; className?: string }) {
  return <span className={cn("inline-flex max-w-44 items-center gap-1.5 rounded-md border bg-background px-1.5 py-0.5 text-xs whitespace-nowrap", className)}>{color && <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: color }} />}<span className="truncate">{children}</span></span>;
}
export function Facts({ items }: { items: [string, React.ReactNode][] }) {
  return <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">{items.map(([k, v]) => <div key={k} className="contents"><dt className="text-muted-foreground">{k}</dt><dd className="break-words">{v || <span className="text-muted-foreground">Not set</span>}</dd></div>)}</dl>;
}
export function Tabs({ items }: { items: { label: string; href: string; active: boolean }[] }) {
  return <nav className="flex flex-wrap gap-1" aria-label="Views">{items.map((i) => <Link key={i.href} href={i.href} aria-current={i.active ? "page" : undefined} className={cn("rounded-md px-2.5 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", i.active ? "bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-muted")}>{i.label}</Link>)}</nav>;
}
export const linkClass = "font-medium text-foreground underline-offset-2 hover:text-primary hover:underline";
/** Only ever renders http(s) targets, whatever an import or API stored. */
export function ExternalLink({ href }: { href: string | null }) {
  if (!href || !/^https?:\/\//i.test(href)) return null;
  return <a href={href} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{href.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}</a>;
}
/** Horizontal bars in plain HTML: every value is a visible label, so the chart is also its own table. */
export function Bars({ items }: { items: { label: string; value: number; text: string; href?: string; note?: string }[] }) {
  const max = Math.max(...items.map((i) => i.value), 1);
  return <ul className="grid gap-2 text-sm">{items.map((i, n) => <li key={n} className="grid grid-cols-[minmax(6rem,10rem)_1fr_auto] items-center gap-3"><span className="truncate" title={i.label}>{i.href ? <Link className="hover:underline" href={i.href}>{i.label}</Link> : i.label}</span>
    <span aria-hidden className="h-3"><span className="block h-full rounded-r bg-chart-1" style={{ width: i.value ? `${Math.max((i.value / max) * 100, 1)}%` : 0 }} /></span><span className="text-right tabular-nums">{i.text}{i.note && <span className="text-muted-foreground"> {i.note}</span>}</span></li>)}</ul>;
}
