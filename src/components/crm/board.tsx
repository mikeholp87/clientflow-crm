"use client";
import { closestCorners, DndContext, DragOverlay, KeyboardSensor, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { GripVertical } from "lucide-react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { startTransition, useOptimistic, useState } from "react";
import { toast } from "sonner";
import { moveDeal } from "@/app/actions/crm";
import { Button } from "@/components/ui/button";
import type { DealRow, Pipeline, Stage } from "@/server/crm/records";
import { LOST_REASONS } from "@/lib/constants";
import { recurring } from "@/lib/deal-format";
import { ago, date, money } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useApp, useCan } from "./app-context";
import { FormDialog, RecordForm } from "./form";
import { DealForm } from "./record-forms";
import { Empty, Page, Tabs } from "./ui";

type Move = { id: string; stage: Stage; beforeId: string | null };
/** One total per currency: amounts in different currencies are never added together. */
export function totals(deals: DealRow[], weight = false): string {
  const by = new Map<string, number>();
  for (const d of deals) by.set(d.currency, (by.get(d.currency) ?? 0) + (weight ? (d.value_minor * d.probability) / 100 : d.value_minor));
  return [...by].filter(([, v]) => v > 0).map(([c, v]) => money(Math.round(v), c, true)).join(" + ") || "No value";
}

function Card({ deal, handle, now }: { deal: DealRow; handle?: React.ReactNode; now: number }) {
  const { ctx } = useApp();
  const days = Math.floor((now - new Date(deal.stage_entered_at).getTime()) / 864e5);
  return (
    <article className={cn("grid gap-1.5 rounded-lg border bg-card p-2.5 text-xs shadow-xs", deal.stalled && "border-warning/60")}>
      <div className="flex items-start gap-1"><Link href={`/deals/${deal.id}`} className="flex-1 text-[13px] leading-snug font-medium hover:text-primary">{deal.title}</Link>{handle}</div>
      {(deal.company_name || deal.contact_name) && <p className="truncate text-muted-foreground">{[deal.company_name, deal.contact_name].filter(Boolean).join(", ")}</p>}
      <p className="font-medium tabular-nums">{money(deal.value_minor, deal.currency)}{recurring(deal) && <span className="font-normal text-muted-foreground"> and {recurring(deal)}</span>}</p>
      {deal.status === "open" && <p className={cn("truncate", !deal.next_action && "text-warning")}>{deal.next_action ? `Next: ${deal.next_action}` : "No next action"}</p>}
      {deal.lost_reason && <p className="truncate text-muted-foreground">Lost: {deal.lost_reason}</p>}
      <div className="flex flex-wrap gap-x-2 text-muted-foreground" suppressHydrationWarning>
        <span>{days === 0 ? "New in stage" : `${days}d in stage`}</span>{deal.expected_close_on && <span>Close {date(deal.expected_close_on, ctx.timezone)}</span>}{deal.priority === "high" && <span className="font-medium text-destructive">High priority</span>}
      </div>
      <p className="truncate text-muted-foreground" suppressHydrationWarning>{deal.owner_name ?? "Unassigned"}, {deal.stalled ? <span className="font-medium text-warning">stalled, last active {ago(deal.last_activity_at)}</span> : <>active {ago(deal.last_activity_at)}</>}</p>
    </article>
  );
}
function DraggableCard({ deal, canWrite, now }: { deal: DealRow; canWrite: boolean; now: number }) {
  const { setNodeRef: dragRef, setActivatorNodeRef, attributes, listeners, isDragging } = useDraggable({ id: deal.id, disabled: !canWrite });
  const { setNodeRef: dropRef, isOver } = useDroppable({ id: `deal:${deal.id}` });
  return (
    <div ref={(n) => { dragRef(n); dropRef(n); }} className={cn("rounded-lg", isDragging && "opacity-40", isOver && !isDragging && "ring-2 ring-primary")}>
      <Card deal={deal} now={now} handle={canWrite && <button type="button" ref={setActivatorNodeRef} {...attributes} {...listeners} aria-label={`Move ${deal.title}`} className="cursor-grab touch-none rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"><GripVertical className="size-4" /></button>} />
    </div>
  );
}
function Column({ stage, deals, canWrite, now }: { stage: Stage; deals: DealRow[]; canWrite: boolean; now: number }) {
  const { setNodeRef, isOver } = useDroppable({ id: `stage:${stage.id}` });
  return (
    <section aria-label={stage.name} data-stage={stage.name} className="flex w-64 shrink-0 flex-col rounded-lg border bg-muted/50">
      <header className="border-b px-3 py-2"><h2 className="flex items-center gap-2 text-[13px] font-medium"><span aria-hidden className="size-2 rounded-full" style={{ background: stage.color }} /><span className="truncate">{stage.name}</span><span className="ml-auto text-muted-foreground tabular-nums">{deals.length}</span></h2>
        <p className="text-xs text-muted-foreground tabular-nums">{totals(deals)}{stage.kind === "open" && `, ${stage.probability}%`}</p></header>
      <div ref={setNodeRef} className={cn("grid min-h-24 flex-1 content-start gap-2 overflow-y-auto p-2", isOver && "bg-accent/60")}>{deals.map((d) => <DraggableCard key={d.id} deal={d} canWrite={canWrite} now={now} />)}</div>
    </section>
  );
}

export function Board({ pipeline, deals, view, now }: { pipeline: Pipeline; deals: DealRow[]; view: "board" | "forecast"; now: number }) {
  const { pipelines } = useApp();
  const router = useRouter();
  const canWrite = useCan("deals.write"), canManage = useCan("pipelines.manage");
  const [creating, setCreating] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [losing, setLosing] = useState<Move | null>(null);
  // The card moves at once. If the save fails, React discards the optimistic state and the card returns.
  const [shown, applyMove] = useOptimistic(deals, (list: DealRow[], m: Move) => {
    const deal = list.find((d) => d.id === m.id);
    if (!deal) return list;
    const rest = list.filter((d) => d.id !== m.id), at = m.beforeId ? rest.findIndex((d) => d.id === m.beforeId) : -1;
    const next = { ...deal, stage_id: m.stage.id, stage_name: m.stage.name, stage_color: m.stage.color, probability: m.stage.probability, status: m.stage.kind, stage_entered_at: new Date(now) };
    return at < 0 ? [...rest, next] : [...rest.slice(0, at), next, ...rest.slice(at)];
  });
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }), useSensor(KeyboardSensor));
  const commit = (m: Move, lost_reason?: string) => startTransition(async () => {
    applyMove(m);
    const r = await moveDeal({ id: m.id, stage_id: m.stage.id, before_id: m.beforeId, lost_reason, expected_stage_id: deals.find((d) => d.id === m.id)?.stage_id })
      .catch(() => ({ ok: false as const, error: "Could not reach the server. The deal was not moved." }));
    if (!r.ok) { toast.error(r.error); router.refresh(); }
  });
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    if (!over) return;
    const [kind, id] = String(over.id).split(":"), target = kind === "deal" ? shown.find((d) => d.id === id) : null;
    const stage = pipeline.stages.find((s) => s.id === (target?.stage_id ?? id)), deal = shown.find((d) => d.id === active.id);
    if (!stage || !deal || target?.id === deal.id || (!target && stage.id === deal.stage_id)) return;
    const m = { id: deal.id, stage, beforeId: target?.id ?? null };
    if (stage.kind === "lost" && deal.stage_id !== stage.id) setLosing(m); else commit(m);
  };
  const active = shown.find((d) => d.id === dragging), open = shown.filter((d) => d.status === "open");
  const months = [...new Set(open.map((d) => d.expected_close_on?.slice(0, 7) ?? ""))].sort((a, b) => (a || "9").localeCompare(b || "9"));
  return (
    <Page title={pipeline.name} actions={<>
      {canManage && <Button variant="outline" size="sm" nativeButton={false} render={<Link href={`/pipelines/settings?id=${pipeline.id}`} />}>Edit stages</Button>}{canWrite && <Button size="sm" onClick={() => setCreating(true)}>New deal</Button>}</>}>
      <div className="flex flex-wrap items-center gap-3"><Tabs items={pipelines.map((p) => ({ label: p.name, href: `/pipelines?id=${p.id}&view=${view}`, active: p.id === pipeline.id }))} />
        <div className="ml-auto"><Tabs items={[{ label: "Board", href: `/pipelines?id=${pipeline.id}`, active: view === "board" }, { label: "Table", href: `/deals?pipeline=${pipeline.id}`, active: false }, { label: "Forecast", href: `/pipelines?id=${pipeline.id}&view=forecast`, active: view === "forecast" }]} /></div></div>
      <p className="text-sm text-muted-foreground tabular-nums">Open one-time value {totals(open)}. Weighted by stage probability {totals(open, true)}.</p>
      {view === "forecast" ? (
        <div className="overflow-x-auto rounded-lg border bg-card">{months.length === 0 ? <Empty title="No open deals to forecast" /> : (
          <table className="w-full text-sm"><thead className="border-b text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2 font-medium">Expected close</th><th className="px-3 text-right font-medium">Deals</th><th className="px-3 text-right font-medium">One-time value</th><th className="px-3 text-right font-medium">Weighted</th></tr></thead>
            <tbody>{months.map((m) => { const l = open.filter((d) => (d.expected_close_on?.slice(0, 7) ?? "") === m); return <tr key={m} className="border-b last:border-0"><td className="px-3 py-2">{m ? new Date(`${m}-01T00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : "No date set"}</td><td className="px-3 text-right tabular-nums">{l.length}</td><td className="px-3 text-right tabular-nums">{totals(l)}</td><td className="px-3 text-right tabular-nums">{totals(l, true)}</td></tr>; })}</tbody></table>)}</div>
      ) : (
        <DndContext id="board" sensors={sensors} collisionDetection={closestCorners} onDragStart={(e) => setDragging(String(e.active.id))} onDragCancel={() => setDragging(null)} onDragEnd={onDragEnd}>
          <div className="flex h-[calc(100dvh-15rem)] min-h-96 gap-3 overflow-x-auto pb-2">{pipeline.stages.map((s) => <Column key={s.id} stage={s} canWrite={canWrite} now={now} deals={shown.filter((d) => d.stage_id === s.id)} />)}</div>
          <DragOverlay>{active && <Card deal={active} now={now} />}</DragOverlay>
        </DndContext>)}
      <FormDialog title="New deal" open={creating} onOpenChange={setCreating}><DealForm preset={{ pipeline_id: pipeline.id }} onDone={() => setCreating(false)} /></FormDialog>
      <FormDialog title="Why was this deal lost?" open={!!losing} onOpenChange={() => setLosing(null)}>
        <RecordForm fields={[{ name: "lost_reason", label: "Lost reason", required: true, wide: true, list: LOST_REASONS }]} defaults={{ lost_reason: "" }} submitLabel="Mark as lost"
          submit={async (v: { lost_reason: string }) => { if (!v.lost_reason.trim()) return { ok: false, error: "Enter a reason", fields: { lost_reason: "Enter a reason" } }; const m = losing!; setLosing(null); commit(m, v.lost_reason); return { ok: true, data: undefined }; }} />
      </FormDialog>
    </Page>
  );
}
