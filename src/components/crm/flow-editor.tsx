"use client";
import "@xyflow/react/style.css";
import { addEdge, Background, Controls, Handle, Position, ReactFlow, type Connection, type Edge, type Node, type NodeProps } from "@xyflow/react";
import { Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FACTS, factType, ON_FAILURE, OPS, problems, START, STEPS, TRIGGERS, type Graph, type Source, type StepField } from "@/lib/flow";
import { cn } from "@/lib/utils";
import { Select } from "./form";

export type Sources = Record<Source, { value: string; label: string }[]>;
type StepNode = Node<{ kind: string; config: Record<string, string>; bad?: boolean; readOnly?: boolean }, "step">;

function Step({ id, data, selected }: NodeProps<StepNode>) {
  const start = id === START, d = start ? TRIGGERS[data.kind] : STEPS[data.kind], c = data.config;
  const detail = start ? "" : data.kind === "condition" ? c.field && `${FACTS[c.field]?.label ?? c.field} ${OPS[c.op]?.label ?? ""} ${/^[0-9a-f-]{36}$/.test(c.value ?? "") ? "" : (c.value ?? "")}` : data.kind === "delay" ? `${c.amount ?? "?"} ${(c.unit ?? "").replace("_", " ")}` : c.title || c.subject || c.titles?.split("\n")[0] || c.tag || c.question || c.description || "";
  return (
    <div className={cn("w-56 rounded-lg border bg-card px-3 py-2 text-left text-card-foreground shadow-xs", selected && "border-primary ring-2 ring-primary/30", data.bad && "border-destructive")}>
      {!start && <Handle type="target" position={Position.Top} />}
      <p className="text-[11px] text-muted-foreground">{start ? "Starts when" : d?.group}</p><p className="text-sm font-medium">{d?.label ?? "Choose a trigger"}</p>{detail && <p className="truncate text-xs text-muted-foreground">{detail}</p>}
      {data.kind === "condition" && !start ? <><div className="mt-1 flex justify-between text-[11px] font-medium"><span>Yes</span><span>No</span></div><Handle type="source" id="yes" position={Position.Bottom} style={{ left: "15%" }} /><Handle type="source" id="no" position={Position.Bottom} style={{ left: "85%" }} /></> : data.kind !== "stop" && <Handle type="source" position={Position.Bottom} />}
    </div>
  );
}
const nodeTypes = { step: Step };
const edgeId = (from: string, when?: string) => `${from}:${when ?? ""}`;
const toEdge = (e: Graph["edges"][number]): Edge => ({ id: edgeId(e.from, e.when), source: e.from, target: e.to, sourceHandle: e.when ?? null, label: e.when === "yes" ? "Yes" : e.when === "no" ? "No" : undefined });
const toNodes = (g: Graph): StepNode[] => [{ id: START, type: "step", position: { x: 0, y: 0 }, deletable: false, data: { kind: g.trigger, config: {} } }, ...g.nodes.map((n): StepNode => ({ id: n.id, type: "step", position: { x: n.x, y: n.y }, data: { kind: n.type, config: n.config } }))];

function FieldBox({ f, value, set, sources }: { f: StepField; value: string; set: (v: string) => void; sources: Sources }) {
  const list = f.from ? [{ value: "", label: f.blank ?? "Choose" }, ...sources[f.from]] : f.options ? [...("" in f.options || !f.required ? [] : [{ value: "", label: "Choose" }]), ...Object.entries(f.options).map(([v, label]) => ({ value: v, label }))] : null;
  return (
    <label className="grid gap-1 text-sm"><span className="font-medium">{f.label}{f.required && <span className="text-destructive" aria-hidden> *</span>}</span>
      {list ? <Select value={value} onChange={(e) => set(e.target.value)} options={value && !list.some((o) => o.value === value) ? [...list, { value, label: "No longer available" }] : list} />
        : f.type === "textarea" ? <Textarea rows={4} value={value} onChange={(e) => set(e.target.value)} /> : <Input type={f.type === "number" ? "number" : "text"} value={value} onChange={(e) => set(e.target.value)} />}
      {f.hint && <span className="text-xs text-muted-foreground">{f.hint}</span>}</label>
  );
}
function Condition({ c, set, sources }: { c: Record<string, string>; set: (v: Record<string, string>) => void; sources: Sources }) {
  const payload = c.field?.startsWith("payload."), type = factType(c.field ?? ""), fact = FACTS[c.field ?? ""], op = OPS[c.op ?? ""], ops = Object.entries(OPS).filter(([, o]) => type && o.for.includes(type)).map(([value, o]) => ({ value, label: o.label }));
  const choices = (c.op === "eq" || c.op === "neq") && (fact?.options ? Object.entries(fact.options).map(([value, label]) => ({ value, label })) : fact?.from ? sources[fact.from] : null);
  return <>
    <label className="grid gap-1 text-sm"><span className="font-medium">Fact</span><Select value={payload ? "payload." : (c.field ?? "")} onChange={(e) => set({ ...c, field: e.target.value, op: "", value: "" })} options={[{ value: "", label: "Choose" }, ...Object.entries(FACTS).map(([value, x]) => ({ value, label: x.label })), { value: "payload.", label: "Webhook data" }]} /></label>
    {payload && <label className="grid gap-1 text-sm"><span className="font-medium">Name in the webhook data</span><Input value={c.field.slice(8)} placeholder="budget" onChange={(e) => set({ ...c, field: `payload.${e.target.value.trim()}` })} /></label>}
    {type && <label className="grid gap-1 text-sm"><span className="font-medium">Comparison</span><Select value={c.op ?? ""} onChange={(e) => set({ ...c, op: e.target.value })} options={[{ value: "", label: "Choose" }, ...ops]} /></label>}
    {op && !op.unary && <label className="grid gap-1 text-sm"><span className="font-medium">{type === "date" ? "Days" : "Value"}</span>{choices ? <Select value={c.value ?? ""} onChange={(e) => set({ ...c, value: e.target.value })} options={[{ value: "", label: "Choose" }, ...choices]} /> : <Input type={type === "text" ? "text" : "number"} value={c.value ?? ""} onChange={(e) => set({ ...c, value: e.target.value })} />}</label>}
  </>;
}

/** Everything the canvas can do is also possible with the form beside it, so the editor works without dragging. */
export default function FlowEditor({ initial, kind, sources, readOnly, onChange }: { initial: Graph; kind: "workflow" | "sequence"; sources: Sources; readOnly: boolean; onChange: (g: Graph) => void }) {
  const [head, setHead] = useState({ trigger: initial.trigger, match: initial.match, config: initial.config }), [nodes, setNodes] = useState(() => toNodes(initial)), [edges, setEdges] = useState(() => initial.edges.map(toEdge)), [picked, setPicked] = useState(START);
  const graph = (n = nodes, e = edges, h = head): Graph => ({ ...h, nodes: n.filter((x) => x.id !== START).map((x) => ({ id: x.id, type: x.data.kind, config: x.data.config, x: Math.round(x.position.x), y: Math.round(x.position.y) })), edges: e.map((x) => ({ from: x.source, to: x.target, ...(x.sourceHandle ? { when: x.sourceHandle as "yes" } : {}) })) });
  const commit = (n: StepNode[], e: Edge[], h = head) => { setNodes(n); setEdges(e); setHead(h); onChange(graph(n, e, h)); };
  const wrong = problems(graph(), kind), badIds = new Set(wrong.map((p) => p.node)), badKey = [...badIds].join();
  const shown = useMemo(() => nodes.map((n): StepNode => ({ ...n, selected: n.id === picked, data: { ...n.data, bad: badIds.has(n.id) } })), [nodes, picked, badKey]); // eslint-disable-line react-hooks/exhaustive-deps -- badKey stands for badIds
  const node = nodes.find((n) => n.id === picked) ?? nodes[0], start = node.id === START, trigger = TRIGGERS[head.trigger], def = STEPS[node.data.kind];
  const types = Object.entries(STEPS).filter(([, d]) => kind === "workflow" || d.sequence), groups = [...new Set(types.map(([, d]) => d.group))];
  const setConfig = (config: Record<string, string>) => commit(nodes.map((n) => (n.id === node.id ? { ...n, data: { ...n.data, config } } : n)), edges);
  const outs: ("yes" | "no" | undefined)[] = start ? [undefined] : node.data.kind === "condition" ? ["yes", "no"] : node.data.kind === "stop" ? [] : [undefined];
  const link = (from: string, to: string, when?: "yes" | "no") => { const rest = edges.filter((e) => e.id !== edgeId(from, when)); return to ? [...rest, toEdge({ from, to, when })] : rest; };
  /** Adds a step after this one. Whatever came next now follows the new step. */
  const insert = (type: string, when?: "yes" | "no") => {
    const nextId = `s${Math.max(0, ...nodes.map((n) => Number(/^s(\d+)$/.exec(n.id)?.[1] ?? 0))) + 1}`, old = edges.find((e) => e.id === edgeId(node.id, when)), y = node.position.y + 120;
    const config = Object.fromEntries(STEPS[type].fields.filter((f) => f.options && !("" in f.options)).map((f) => [f.name, Object.keys(f.options!)[0]]));
    const moved = nodes.map((n) => (old && n.position.y >= y ? { ...n, position: { ...n.position, y: n.position.y + 120 } } : n));
    let e = link(node.id, nextId, when); if (old && type !== "stop") e = [...e, toEdge({ from: nextId, to: old.target, when: type === "condition" ? "yes" : undefined })];
    commit([...moved, { id: nextId, type: "step", position: { x: node.position.x + (when === "no" ? 170 : when === "yes" ? -170 : 0), y }, data: { kind: type, config } }], e); setPicked(nextId);
  };
  const remove = () => { // close the gap when it is unambiguous
    const before = edges.filter((e) => e.target === node.id), after = edges.filter((e) => e.source === node.id);
    commit(nodes.filter((n) => n.id !== node.id), [...edges.filter((e) => e.source !== node.id && e.target !== node.id), ...(after.length === 1 ? before.map((e) => ({ ...e, target: after[0].target })) : [])]); setPicked(before[0]?.source ?? START);
  };
  const label = (n: StepNode) => (n.id === START ? "Start" : `${STEPS[n.data.kind]?.label} (${n.id.slice(1)})`);
  const connect = (c: Connection) => { if (c.source !== c.target) commit(nodes, addEdge({ ...toEdge({ from: c.source, to: c.target, when: (c.sourceHandle as "yes") ?? undefined }) }, edges.filter((e) => e.id !== edgeId(c.source, c.sourceHandle ?? undefined)))); };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="h-[60dvh] min-h-96 overflow-hidden rounded-lg border bg-card [color-scheme:light] dark:[color-scheme:dark] lg:h-[72dvh]">
        <ReactFlow style={{ "--xy-background-color": "var(--background)" } as React.CSSProperties} nodes={shown} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ maxZoom: 1, padding: 0.15 }} minZoom={0.2} nodesDraggable={!readOnly} nodesConnectable={!readOnly} edgesReconnectable={false} deleteKeyCode={readOnly ? null : ["Delete", "Backspace"]}
          onNodeClick={(_, n) => setPicked(n.id)} onConnect={connect} onNodesChange={(ch) => setNodes((ns) => ch.applyTo(ns))} onEdgesChange={(ch) => setEdges((es) => ch.applyTo(es))} onNodeDragStop={() => onChange(graph())} onDelete={(gone) => { const ids = new Set(gone.nodes.map((n) => n.id)), lost = new Set(gone.edges.map((e) => e.id)); commit(nodes.filter((n) => !ids.has(n.id)), edges.filter((e) => !lost.has(e.id) && !ids.has(e.source) && !ids.has(e.target))); setPicked(START); }}>
          <Background /><Controls showInteractive={false} /></ReactFlow>
      </div>
      <aside aria-label="Step settings" className="grid content-start gap-4 rounded-lg border bg-card p-4 lg:max-h-[72dvh] lg:overflow-y-auto">
        <label className="grid gap-1 text-sm"><span className="font-medium">Editing</span><Select value={node.id} onChange={(e) => setPicked(e.target.value)} options={nodes.map((n) => ({ value: n.id, label: label(n) }))} /></label>
        <fieldset disabled={readOnly} className="grid gap-4">
          {start ? <>
            {kind === "workflow" ? <label className="grid gap-1 text-sm"><span className="font-medium">Starts when</span><Select value={head.trigger} onChange={(e) => commit(nodes.map((n) => (n.id === START ? { ...n, data: { ...n.data, kind: e.target.value } } : n)), edges, { trigger: e.target.value, match: {}, config: {} })} options={Object.entries(TRIGGERS).map(([value, t]) => ({ value, label: t.unavailable ? `${t.label} (not available yet)` : t.label }))} /></label> : null}
            <p className="text-sm text-muted-foreground">{kind === "sequence" ? "Starts when you add a contact. Stops by itself when the contact replies, books a meeting or opts out, when their address bounces, or when their deal closes." : trigger?.about}</p>
            {kind === "workflow" && trigger?.match?.map((f) => <FieldBox key={f.name} f={f} sources={sources} value={head.match[f.name] ?? ""} set={(v) => { const match = { ...head.match, [f.name]: v }; if (!v) delete match[f.name]; commit(nodes, edges, { ...head, match }); }} />)}
            {trigger?.config?.filter((f) => f.name !== "day" || ["week", "month"].includes(head.config.every)).filter((f) => f.name !== "at" || head.config.every !== "hour").map((f) => <FieldBox key={f.name} f={f} sources={sources} value={head.config[f.name] ?? ""} set={(v) => commit(nodes, edges, { ...head, config: { ...head.config, [f.name]: v } })} />)}
          </> : <>
            <p className="text-sm text-muted-foreground">{def.about}</p>
            {node.data.kind === "condition" ? <Condition c={node.data.config} set={setConfig} sources={sources} /> : def.fields.filter((f) => f.name !== "goal" || node.data.config.write === "ai").filter((f) => !["subject", "body"].includes(f.name) || !node.data.config.template_id).map((f) => <FieldBox key={f.name} f={f} sources={sources} value={node.data.config[f.name] ?? ""} set={(v) => setConfig({ ...node.data.config, [f.name]: v })} />)}
            {!["condition", "delay", "approval", "stop"].includes(node.data.kind) && <details className="text-sm"><summary className="cursor-pointer font-medium">If this step fails</summary><div className="mt-3 grid gap-3">{ON_FAILURE.map((f) => <FieldBox key={f.name} f={f} sources={sources} value={node.data.config[f.name] ?? ""} set={(v) => setConfig({ ...node.data.config, [f.name]: v })} />)}<p className="text-xs text-muted-foreground">A step is tried again only when it is certain that nothing happened. A call that may have arrived is never repeated by itself.</p></div></details>}
          </>}
          {outs.map((when) => <div key={when ?? "next"} className="grid gap-2 border-t pt-3">
            <label className="grid gap-1 text-sm"><span className="font-medium">{when === "yes" ? "When yes, go to" : when === "no" ? "When no, go to" : "Next step"}</span><Select value={edges.find((e) => e.id === edgeId(node.id, when))?.target ?? ""} onChange={(e) => commit(nodes, link(node.id, e.target.value, when))} options={[{ value: "", label: "End" }, ...nodes.filter((n) => n.id !== START && n.id !== node.id).map((n) => ({ value: n.id, label: label(n) }))]} /></label>
            <label className="flex items-center gap-2 text-sm"><Plus aria-hidden className="size-4 shrink-0 text-muted-foreground" /><select aria-label={when ? `Add a step when ${when}` : "Add a step after this one"} value="" onChange={(e) => e.target.value && insert(e.target.value, when)} className="h-8 w-full rounded-lg border bg-background px-2 text-sm">
              <option value="">{when ? `Add a step when ${when}` : "Add a step after this one"}</option>{groups.map((g) => <optgroup key={g} label={g}>{types.filter(([, d]) => d.group === g).map(([k, d]) => <option key={k} value={k}>{d.label}</option>)}</optgroup>)}</select></label></div>)}
          {!start && <div><Button type="button" size="sm" variant="ghost" onClick={remove}><Trash2 />Remove step</Button></div>}
        </fieldset>
        <div role="status" className="border-t pt-3 text-sm">{wrong.length === 0 ? <p className="text-success">Ready to publish</p> : <><p className="font-medium">To fix before publishing</p><ul className="mt-1 grid gap-1">{wrong.slice(0, 8).map((p, k) => <li key={k}><button type="button" className="text-left text-destructive hover:underline" onClick={() => p.node && nodes.some((n) => n.id === p.node) && setPicked(p.node)}>{p.message}</button></li>)}</ul></>}</div>
      </aside>
    </div>
  );
}
