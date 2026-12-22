"use client";
import { useQuery } from "@tanstack/react-query";
import { Bell, Bot, Building2, Briefcase, Check, ChevronsUpDown, ListChecks, LogOut, Menu, Moon, PanelLeft, Plus, Search, Settings, Sun, User, Users } from "lucide-react";
import { useTheme } from "next-themes";
import Link from "@/components/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { switchBusiness, switchOrganization } from "@/app/actions/admin";
import { logout } from "@/app/actions/auth";
import { savePreference } from "@/app/actions/crm";
import { Button } from "@/components/ui/button";
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import type { SearchHit } from "@/server/crm/records";
import { cn } from "@/lib/utils";
import { useApp } from "./app-context";
import { FormDialog } from "./form";
import { NAV } from "./nav";
import { ActivityForm, CompanyForm, ContactForm, DealForm, TaskForm } from "./record-forms";

const CREATE = [
  { key: "contact", label: "Contact", icon: Users, permission: "contacts.write", Form: ContactForm }, { key: "company", label: "Company", icon: Building2, permission: "contacts.write", Form: CompanyForm },
  { key: "deal", label: "Deal", icon: Briefcase, permission: "deals.write", Form: DealForm }, { key: "task", label: "Task", icon: ListChecks, permission: "tasks.write", Form: TaskForm },
  { key: "activity", label: "Call or meeting", icon: Bell, permission: "tasks.write", Form: ActivityForm },
] as const;

function Nav({ collapsed, onNavigate }: { collapsed?: boolean; onNavigate?: () => void }) {
  const path = usePathname();
  const { ctx } = useApp();
  // The longest match wins, so /reports/sales marks Sales Analytics and not Custom Reports as well.
  const current = NAV.flatMap((g) => g.items).filter((i) => i.href && (path === i.href || path.startsWith(`${i.href}/`))).sort((a, b) => b.href!.length - a.href!.length)[0]?.href;
  return (
    <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 pb-6">
      {NAV.map((g) => (
        <div key={g.group} className="mt-4 first:mt-1">
          {!collapsed && <h2 className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">{g.group}</h2>}
          <ul className="grid gap-px">
            {g.items.filter((i) => !i.permission || ctx.permissions.includes(i.permission)).map((i) => {
              const active = !!i.href && i.href === current;
              const cls = "flex h-7 items-center gap-2 rounded-md px-2 text-[13px]";
              return (
                <li key={i.label}>
                  {i.href ? (
                    <Link href={i.href} onClick={onNavigate} title={collapsed ? i.label : undefined} aria-label={i.label} aria-current={active ? "page" : undefined}
                      className={cn(cls, "outline-none hover:bg-sidebar-accent/60 focus-visible:ring-2 focus-visible:ring-ring", active && "bg-sidebar-accent font-medium text-sidebar-accent-foreground")}>
                      <i.icon className="size-4 shrink-0" />{!collapsed && i.label}
                    </Link>
                  ) : (
                    <span aria-disabled="true" title={`${i.label} is not available yet`} className={cn(cls, "cursor-not-allowed text-muted-foreground/70")}>
                      <i.icon className="size-4 shrink-0" />{!collapsed && <>{i.label}<span className="ml-auto text-[10px]">Not built</span></>}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function BusinessSwitcher() {
  const { ctx, organizations } = useApp();
  const router = useRouter();
  const [pending, start] = useTransition();
  const current = ctx.businesses.find((b) => b.id === ctx.businessId);
  const go = (run: () => Promise<{ ok: boolean; error?: string }>) => start(async () => { const r = await run(); if (r.ok) router.refresh(); else toast.error(r.error); });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={pending} aria-label="Switch business" className="flex h-8 max-w-56 items-center gap-2 rounded-lg border bg-card px-2.5 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
        <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ background: current?.color ?? "var(--muted-foreground)" }} />
        <span className="truncate">{current?.name ?? "All businesses"}</span><ChevronsUpDown className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={() => go(() => switchBusiness({ id: null }))}>All businesses{!ctx.businessId && <Check className="ml-auto" />}</DropdownMenuItem>
          {ctx.businesses.map((b) => (
            <DropdownMenuItem key={b.id} onClick={() => go(() => switchBusiness({ id: b.id }))}>
              <span aria-hidden className="size-2.5 rounded-full" style={{ background: b.color }} /><span className="truncate">{b.name}</span>{b.id === ctx.businessId && <Check className="ml-auto" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        {organizations.length > 1 && <><DropdownMenuSeparator /><DropdownMenuGroup><DropdownMenuLabel>Organizations</DropdownMenuLabel>
          {organizations.map((o) => <DropdownMenuItem key={o.id} onClick={() => go(() => switchOrganization({ id: o.id }))}>{o.name}{o.id === ctx.orgId && <Check className="ml-auto" />}</DropdownMenuItem>)}</DropdownMenuGroup></>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const HREF = { contact: "/contacts/", company: "/companies/", deal: "/deals/", task: "/tasks?q=" };
const ICON = { contact: Users, company: Building2, deal: Briefcase, task: ListChecks };
function Palette({ open, setOpen, create }: { open: boolean; setOpen: (o: boolean) => void; create: (k: string) => void }) {
  const router = useRouter();
  const { ctx } = useApp();
  const [q, setQ] = useState("");
  const { data: hits = [], isFetching, isError } = useQuery<SearchHit[]>({
    queryKey: ["search", ctx.businessId, q], enabled: open && q.trim().length > 1, placeholderData: (p) => p,
    queryFn: async ({ signal }) => { const r = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal }); if (!r.ok) throw new Error(); return r.json(); },
  });
  const close = () => { setOpen(false); setQ(""); };
  const match = (s: string) => s.toLowerCase().includes(q.trim().toLowerCase());
  const pages = NAV.flatMap((g) => g.items).filter((i) => i.href && (!i.permission || ctx.permissions.includes(i.permission)) && match(i.label));
  const makes = CREATE.filter((c) => ctx.permissions.includes(c.permission) && match(`new create ${c.label}`));
  return (
    <CommandDialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())} title="Search and commands" description="Search records, open pages, or create something">
      <Command shouldFilter={false}>
        <CommandInput value={q} onValueChange={setQ} placeholder="Search contacts, companies, deals, tasks" />
        <CommandList className="max-h-96">
          <CommandEmpty>{isError ? "Search failed. Try again." : isFetching ? "Searching" : "Nothing found"}</CommandEmpty>
          {q.trim().length > 1 && hits.length > 0 && <CommandGroup heading="Records">{hits.map((h) => { const I = ICON[h.kind]; return (
            <CommandItem key={h.kind + h.id} value={h.kind + h.id} onSelect={() => { router.push(HREF[h.kind] + (h.kind === "task" ? encodeURIComponent(h.title) : h.id)); close(); }}>
              <I /><span className="truncate">{h.title}</span><span className="ml-auto truncate text-xs text-muted-foreground">{h.detail ?? h.kind}</span></CommandItem>); })}</CommandGroup>}
          {makes.length > 0 && <CommandGroup heading="Create">{makes.map((c) => <CommandItem key={c.key} value={`create-${c.key}`} onSelect={() => { create(c.key); close(); }}><Plus />New {c.label.toLowerCase()}</CommandItem>)}</CommandGroup>}
          {pages.length > 0 && <CommandGroup heading="Go to">{pages.map((p) => <CommandItem key={p.label} value={`page-${p.label}`} onSelect={() => { router.push(p.href!); close(); }}><p.icon />{p.label}</CommandItem>)}</CommandGroup>}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}

export function Shell({ children, startCollapsed }: { children: React.ReactNode; startCollapsed: boolean }) {
  const path = usePathname();
  const { ctx, unread } = useApp();
  const router = useRouter();
  const { resolvedTheme, setTheme } = useTheme();
  const [collapsed, setCollapsed] = useState(startCollapsed);
  const [mobile, setMobile] = useState(false);
  const [palette, setPalette] = useState(false);
  const [creating, setCreating] = useState<string | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((o) => !o); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const making = CREATE.find((c) => c.key === creating);
  const brand = <Link href="/dashboard" className="flex h-13 items-center gap-2 px-4 text-[15px] font-semibold tracking-tight"><span aria-hidden className="grid size-6 place-items-center rounded-md bg-primary text-xs font-bold text-primary-foreground">A</span>{!collapsed && "Automojic"}</Link>;
  return (
    <div className="flex h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:m-2 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-primary-foreground">Skip to content</a>
      <aside className={cn("hidden shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground md:flex", collapsed ? "w-13" : "w-56")}>{brand}<Nav collapsed={collapsed} /></aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-13 shrink-0 items-center gap-2 border-b bg-card px-3">
          <Sheet open={mobile} onOpenChange={setMobile}>
            <SheetTrigger render={<Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="Open menu" />}><Menu /></SheetTrigger>
            <SheetContent side="left" className="w-64 gap-0 p-0"><SheetTitle className="px-4 py-3">Automojic</SheetTitle><Nav onNavigate={() => setMobile(false)} /></SheetContent>
          </Sheet>
          <Button variant="ghost" size="icon-sm" className="hidden md:inline-flex" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={() => { setCollapsed(!collapsed); void savePreference({ key: "sidebar", value: { collapsed: !collapsed } }); }}><PanelLeft /></Button>
          <BusinessSwitcher />
          <button type="button" onClick={() => setPalette(true)} className="ml-auto flex h-8 items-center gap-2 rounded-lg border bg-background px-2.5 text-sm text-muted-foreground outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring md:w-72">
            <Search className="size-4" /><span className="hidden md:inline">Search or jump to</span><kbd className="ml-auto hidden rounded border bg-card px-1.5 text-[11px] md:inline">Ctrl K</kbd><span className="sr-only md:hidden">Search</span>
          </button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button size="sm" />}><Plus /><span className="hidden sm:inline">Create</span><span className="sr-only sm:hidden">Create</span></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">{CREATE.filter((c) => ctx.permissions.includes(c.permission)).map((c) => <DropdownMenuItem key={c.key} onClick={() => setCreating(c.key)}><c.icon />{c.label}</DropdownMenuItem>)}</DropdownMenuContent>
          </DropdownMenu>
          {ctx.permissions.includes("ai.use") && <Button variant="ghost" size="icon-sm" className="max-sm:hidden" aria-label="AI assistant" nativeButton={false} render={<Link href={/^\/(contacts|companies|deals)\/[0-9a-f-]{36}$/.test(path) ? `/assistant?from=${path}` : "/assistant"} />}><Bot /></Button>}
          <Button variant="ghost" size="icon-sm" className="relative" aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`} nativeButton={false} render={<Link href="/notifications" />}><Bell />{unread > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-destructive" />}</Button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Account menu" />}><User /></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuGroup><DropdownMenuLabel className="truncate">{ctx.fullName || ctx.email}<span className="block truncate font-normal">{ctx.orgName}</span></DropdownMenuLabel></DropdownMenuGroup><DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => router.push("/settings")}><Settings />Settings</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}><Sun className="dark:hidden" /><Moon className="hidden dark:block" />Switch theme</DropdownMenuItem>
              <DropdownMenuItem onClick={() => void logout()}><LogOut />Sign out</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        {ctx.isDemo && <p className="border-b bg-warning/10 px-4 py-1.5 text-center text-xs text-warning">Demonstration workspace. All people, companies and figures here are fictional.</p>}
        <main id="main" tabIndex={-1} className="flex-1 overflow-y-auto outline-none">{children}</main>
      </div>
      <Palette open={palette} setOpen={setPalette} create={setCreating} />
      {making && <FormDialog title={`New ${making.label.toLowerCase()}`} open onOpenChange={() => setCreating(null)}><making.Form onDone={() => setCreating(null)} /></FormDialog>}
    </div>
  );
}
