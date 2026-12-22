"use client";
import { ArrowDown, ArrowUp, Copy, Plus, X } from "lucide-react";
import NextImage from "next/image";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import * as A from "@/app/actions/admin";
import { deleteAccount, deleteOrganization, setMemberPermission, setRetention } from "@/app/actions/platform";
import { markNotificationsRead } from "@/app/actions/crm";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CustomField, Pipeline, Stage } from "@/server/crm/records";
import { CURRENCIES, ROLES, STAGE_FIELDS, TIMEZONES } from "@/lib/constants";
import { fromMinor } from "@/lib/format";
import { supabaseBrowser } from "@/lib/supabase-browser";
import { useApp, useCan } from "./app-context";
import { ActionButton, FormDialog, named, opts, RecordForm, Select } from "./form";
import { ExternalLink, Page, Panel, Pill } from "./ui";

const same = (l: string[]) => l.map((v) => ({ value: v, label: v }));
export const MarkRead = () => <ActionButton size="sm" variant="outline" run={() => markNotificationsRead({})}>Mark all as read</ActionButton>;

export type BusinessRecord = { id: string; name: string; website: string | null; description: string; color: string; logo_url: string | null; booking_url: string | null; email_signature: string; currency: string; timezone: string; monthly_revenue_target_minor: number | null; stalled_after_days: number; archived_at: Date | null };
export function Businesses({ items }: { items: BusinessRecord[] }) {
  const can = useCan("settings.manage");
  const { ctx } = useApp();
  const [edit, setEdit] = useState<BusinessRecord | "new" | null>(null);
  const b = edit && edit !== "new" ? edit : null;
  return (
    <Page title="Businesses" count={items.length} actions={can && ctx.orgWide && <Button size="sm" onClick={() => setEdit("new")}>New business</Button>}>
      <Panel><ul className="divide-y text-sm">{items.map((x) => <li key={x.id} className="flex items-center gap-3 py-3"><span aria-hidden className="size-3 rounded-full" style={{ background: x.color }} />
        <div className="min-w-0 flex-1"><p className="font-medium">{x.name}{x.archived_at && <span className="font-normal text-muted-foreground"> (archived)</span>}</p><p className="truncate text-muted-foreground">{x.description} <ExternalLink href={x.website} /></p></div><span className="text-muted-foreground">{x.currency}, {x.timezone}</span>
        {can && <><Button size="sm" variant="outline" onClick={() => setEdit(x)}>Edit</Button><ActionButton size="sm" variant="ghost" confirm={x.archived_at ? undefined : "Archive this business? Its records stay, but it disappears from menus."} run={() => A.archiveBusiness({ id: x.id, archived: !x.archived_at })}>{x.archived_at ? "Restore" : "Archive"}</ActionButton></>}</li>)}</ul></Panel>
      <FormDialog title={b ? `Edit ${b.name}` : "New business"} open={!!edit} onOpenChange={() => setEdit(null)}>
        <RecordForm success="Business saved" onDone={() => setEdit(null)} submit={(v: never) => (b ? A.updateBusiness({ id: b.id, input: v }) : A.createBusiness(v)) as never}
          defaults={{ name: b?.name ?? "", website: b?.website ?? "", description: b?.description ?? "", color: b?.color ?? "#2563EB", logo_url: b?.logo_url ?? "", booking_url: b?.booking_url ?? "", email_signature: b?.email_signature ?? "", currency: b?.currency ?? "USD", timezone: b?.timezone ?? ctx.timezone, stalled_after_days: b?.stalled_after_days ?? 14, revenue_target: b?.monthly_revenue_target_minor != null ? fromMinor(b.monthly_revenue_target_minor, b.currency) : "" }}
          fields={[{ name: "name", label: "Business name", required: true }, { name: "color", label: "Color", type: "color" }, { name: "website", label: "Website" }, { name: "booking_url", label: "Booking link" }, { name: "logo_url", label: "Logo address" }, { name: "currency", label: "Default currency", type: "select", options: same(CURRENCIES) }, { name: "timezone", label: "Time zone", type: "select", options: same([...new Set([b?.timezone ?? "UTC", ...TIMEZONES])]) }, { name: "revenue_target", label: "Monthly revenue target" }, { name: "stalled_after_days", label: "Deals stall after (days)", type: "number" }, { name: "description", label: "Description", wide: true }, { name: "email_signature", label: "Email signature", type: "textarea" }]} />
      </FormDialog>
    </Page>
  );
}

type Draft = Omit<Stage, "id" | "position"> & { id?: string; key: string };
export function PipelineEditor({ pipeline }: { pipeline: Pipeline | null }) {
  const router = useRouter();
  const [name, setName] = useState(pipeline?.name ?? "");
  const blank = (n: string, kind: Stage["kind"], probability: number, color: string): Draft => ({ key: crypto.randomUUID(), name: n, kind, probability, color, required_fields: [], stalled_after_days: null, auto_task_title: null, auto_task_due_days: 1 });
  const [stages, setStages] = useState<Draft[]>(() => pipeline?.stages.map((s) => ({ ...s, key: s.id })) ?? [blank("New", "open", 10, "#64748B"), blank("Closed Won", "won", 100, "#16A34A"), blank("Closed Lost", "lost", 0, "#DC2626")]);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const patch = (i: number, p: Partial<Draft>) => setStages(stages.map((s, n) => (n === i ? { ...s, ...p } : s)));
  const swap = (i: number, j: number) => { const l = [...stages]; [l[i], l[j]] = [l[j], l[i]]; setStages(l); };
  return (
    <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); start(async () => { const r = await A.savePipeline({ id: pipeline?.id, name, stages: stages.map(({ key: _k, ...s }) => s) as never }); if (r.ok) { toast.success("Pipeline saved"); router.push(`/pipelines?id=${r.data}`); } else setError(r.error); }); }}>
      <label className="grid max-w-sm gap-1.5 text-sm font-medium">Pipeline name<Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} className="bg-card" /></label>
      <ol className="grid gap-2">{stages.map((s, i) => (
        <li key={s.key} className="grid gap-2 rounded-lg border bg-card p-3 text-sm">
          <div className="flex flex-wrap items-end gap-2">
            <Input type="color" aria-label={`Color of stage ${i + 1}`} className="w-10 p-1" value={s.color} onChange={(e) => patch(i, { color: e.target.value })} /><Input aria-label={`Name of stage ${i + 1}`} className="w-52" required maxLength={80} value={s.name} onChange={(e) => patch(i, { name: e.target.value })} />
            <Select aria-label="Stage type" className="w-24" value={s.kind} onChange={(e) => patch(i, { kind: e.target.value as Stage["kind"], ...(e.target.value === "won" ? { probability: 100 } : e.target.value === "lost" ? { probability: 0 } : {}) })} options={[{ value: "open", label: "Open" }, { value: "won", label: "Won" }, { value: "lost", label: "Lost" }]} />
            <label className="flex items-center gap-1.5">Probability<Input type="number" min={0} max={100} className="w-18" value={s.probability} onChange={(e) => patch(i, { probability: Number(e.target.value) })} />%</label>
            <label className="flex items-center gap-1.5">Stalls after<Input type="number" min={1} max={365} placeholder="default" className="w-22" value={s.stalled_after_days ?? ""} onChange={(e) => patch(i, { stalled_after_days: e.target.value ? Number(e.target.value) : null })} />days</label>
            <span className="ml-auto flex"><Button type="button" variant="ghost" size="icon-sm" aria-label={`Move ${s.name} up`} disabled={i === 0} onClick={() => swap(i, i - 1)}><ArrowUp /></Button><Button type="button" variant="ghost" size="icon-sm" aria-label={`Move ${s.name} down`} disabled={i === stages.length - 1} onClick={() => swap(i, i + 1)}><ArrowDown /></Button><Button type="button" variant="ghost" size="icon-sm" aria-label={`Remove ${s.name}`} onClick={() => setStages(stages.filter((_, n) => n !== i))}><X /></Button></span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-muted-foreground"><span>Required to enter:</span>{opts(STAGE_FIELDS).map((f) => <label key={f.value} className="flex items-center gap-1.5"><input type="checkbox" className="size-3.5 accent-primary" checked={s.required_fields.includes(f.value)} onChange={(e) => patch(i, { required_fields: e.target.checked ? [...s.required_fields, f.value] : s.required_fields.filter((x) => x !== f.value) })} />{f.label}</label>)}</div>
          <div className="flex flex-wrap items-center gap-2 text-muted-foreground"><label className="flex items-center gap-2">Create a task on entry<Input className="w-64 text-foreground" placeholder="No automatic task" value={s.auto_task_title ?? ""} onChange={(e) => patch(i, { auto_task_title: e.target.value || null })} /></label>{s.auto_task_title && <label className="flex items-center gap-1.5">due in<Input type="number" min={0} max={365} className="w-18" value={s.auto_task_due_days} onChange={(e) => patch(i, { auto_task_due_days: Number(e.target.value) })} />days</label>}</div>
        </li>))}</ol>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex gap-2"><Button type="button" variant="outline" onClick={() => setStages([...stages, blank("", "open", 50, "#2563EB")])}><Plus />Add stage</Button><Button type="submit" disabled={pending}>{pending ? "Saving" : "Save pipeline"}</Button>
        {pipeline && <ActionButton type="button" variant="ghost" className="ml-auto" confirm="Archive this pipeline?" run={() => A.archivePipeline({ id: pipeline.id })} onDone={() => router.push("/pipelines")}>Archive pipeline</ActionButton>}</div>
    </form>
  );
}

export type Member = { user_id: string; name: string; email: string; role: string; all_businesses: boolean; business_ids: string[]; overrides: Record<string, boolean> };
export type Invite = { id: string; email: string; role: string; expires_at: Date };
export function Team({ members, invites, matrix, permissions }: { members: Member[]; invites: Invite[]; matrix: Record<string, string[]>; permissions: { key: string; description: string }[] }) {
  const { ctx } = useApp();
  const can = useCan("members.manage") && ctx.orgWide, owner = ctx.role === "owner";
  const [inviting, setInviting] = useState(false);
  const [link, setLink] = useState("");
  const [edit, setEdit] = useState<Member | null>(null), [special, setSpecial] = useState<string | null>(null), person = members.find((m) => m.user_id === special);
  const roles = opts(ROLES);
  const access = [{ name: "all_businesses", label: "Access to all businesses", type: "checkbox" as const, wide: true }];
  const chooser = (v: Record<string, unknown>) => (v.all_businesses ? [] : [{ name: "business_ids", label: "Businesses", type: "checks" as const, options: named(ctx.businesses) }]);
  return (
    <Page title="Team members" count={members.length} actions={can && <Button size="sm" onClick={() => { setLink(""); setInviting(true); }}>Invite</Button>}>
      <Panel><ul className="divide-y text-sm">{members.map((m) => <li key={m.user_id} className="flex flex-wrap items-center gap-3 py-2.5"><div className="min-w-0 flex-1"><p className="font-medium">{m.name || m.email}{m.user_id === ctx.userId && <span className="font-normal text-muted-foreground"> (you)</span>}</p><p className="text-muted-foreground">{m.email}</p></div>
        <Pill>{ROLES[m.role as keyof typeof ROLES]}</Pill><span className="text-muted-foreground">{m.all_businesses || m.role === "owner" ? "All businesses" : `${m.business_ids.length} businesses`}</span>
        {Object.keys(m.overrides).length > 0 && <Pill>{Object.keys(m.overrides).length} {Object.keys(m.overrides).length === 1 ? "exception" : "exceptions"}</Pill>}{owner && m.role !== "owner" && <Button size="sm" variant="outline" aria-label={`Permissions of ${m.name || m.email}`} onClick={() => setSpecial(m.user_id)}>Permissions</Button>}
        {can && m.user_id !== ctx.userId && (m.role !== "owner" || owner) && <><Button size="sm" variant="outline" onClick={() => setEdit(m)}>Edit</Button><ActionButton size="sm" variant="ghost" confirm={`Remove ${m.name || m.email}? They lose access at once. Records they own become unassigned.`} run={() => A.removeMember({ user_id: m.user_id })}>Remove</ActionButton></>}</li>)}</ul></Panel>
      {invites.length > 0 && <Panel title="Pending invitations"><ul className="divide-y text-sm">{invites.map((i) => <li key={i.id} className="flex items-center gap-3 py-2"><span className="flex-1">{i.email}</span><Pill>{ROLES[i.role as keyof typeof ROLES]}</Pill><ActionButton size="sm" variant="ghost" run={() => A.revokeInvite({ id: i.id })}>Revoke</ActionButton></li>)}</ul></Panel>}
      <Panel title="Role permissions"><p className="mb-3 text-sm text-muted-foreground">Owners always hold every permission.{!owner && " Only an owner can change this table."}</p>
        <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr><th className="py-2 text-left font-medium">Permission</th>{roles.filter((r) => r.value !== "owner").map((r) => <th key={r.value} className="px-2 text-center font-medium">{r.label}</th>)}</tr></thead><tbody>{permissions.map((p) => <tr key={p.key} className="border-t"><th scope="row" className="py-2 pr-3 text-left font-normal">{p.description}</th>{roles.filter((r) => r.value !== "owner").map((r) => <td key={r.value} className="text-center"><input type="checkbox" className="size-3.5 accent-primary" aria-label={`${r.label}: ${p.description}`} disabled={!owner} checked={matrix[r.value]?.includes(p.key) ?? false} onChange={async (e) => { const x = await A.setRolePermission({ role: r.value as "admin", permission: p.key, on: e.target.checked }); if (!x.ok) toast.error(x.error); }} /></td>)}</tr>)}</tbody></table></div></Panel>
      <FormDialog title="Invite a team member" open={inviting} onOpenChange={setInviting}>
        {link ? <div className="grid gap-2 text-sm"><p>Send this link yourself. It works once, only for that email address, and expires in 7 days. It is not shown again.</p><div className="flex gap-2"><Input readOnly aria-label="Invitation link" value={link} /><Button aria-label="Copy link" onClick={() => void navigator.clipboard.writeText(link).then(() => toast.success("Copied"))}><Copy /></Button></div></div>
          : <RecordForm submitLabel="Create invitation link" submit={(v: never) => A.invite(v)} onDone={setLink} defaults={{ email: "", role: "sales_rep", all_businesses: false, business_ids: [] }} fields={(v) => [{ name: "email", label: "Email address", type: "email", required: true }, { name: "role", label: "Role", type: "select", options: roles.filter((r) => r.value !== "owner") }, ...access, ...chooser(v)]} />}
      </FormDialog>
      <FormDialog title={edit?.name || edit?.email || ""} open={!!edit} onOpenChange={() => setEdit(null)}>{edit && <RecordForm success="Member updated" onDone={() => setEdit(null)} submit={(v: never) => A.updateMember({ user_id: edit.user_id, ...(v as object) } as never)} defaults={{ role: edit.role, all_businesses: edit.all_businesses, business_ids: edit.business_ids }} fields={(v) => [{ name: "role", label: "Role", type: "select", options: roles.filter((r) => r.value !== "owner" || owner) }, ...access, ...chooser(v)]} />}</FormDialog>
      <FormDialog title={`Permissions of ${person?.name || person?.email || ""}`} open={!!person} onOpenChange={() => setSpecial(null)}>{person && <><p className="text-sm text-muted-foreground">Exceptions for this person only. Everything else follows the {ROLES[person.role as keyof typeof ROLES]} role. Changes apply at once, to their API keys too.</p>
        <ul className="divide-y text-sm">{permissions.map((p) => { const role = matrix[person.role]?.includes(p.key) ?? false, now = person.overrides[p.key]; return <li key={p.key} className="flex items-center gap-3 py-2"><span className="flex-1">{p.description}</span><Select aria-label={p.description} className="w-44" value={now === undefined ? "role" : now ? "yes" : "no"} onChange={async (e) => { const r = await setMemberPermission({ user_id: person.user_id, permission: p.key, allowed: e.target.value as "role" }); if (!r.ok) toast.error(r.error); }} options={[{ value: "role", label: `As role (${role ? "yes" : "no"})` }, { value: "yes", label: "Always" }, { value: "no", label: "Never" }]} /></li>; })}</ul></>}</FormDialog>
    </Page>
  );
}

const MONTHS = { "": "Forever", "3": "3 months", "6": "6 months", "12": "1 year", "24": "2 years", "36": "3 years", "60": "5 years", "120": "10 years" };
/** Export, history and deletion. Deleting asks for a typed name, because nothing here can be undone. */
function DataSettings({ retention }: { retention: number | null }) {
  const { ctx } = useApp(), owner = ctx.role === "owner", router = useRouter(), away = () => { router.push("/"); router.refresh(); };
  return <>
    {owner && <Panel title="Export everything"><div className="grid justify-items-start gap-3 text-sm"><p>One file with every record of this workspace, one JSON object per line. Keys, passwords and links that grant access are left out. File attachments are listed by name only, and private chats and views of other members stay private.</p><Button size="sm" variant="outline" nativeButton={false} render={<a href="/api/export" download />}>Download export</Button></div></Panel>}
    {owner && <Panel title="History"><RecordForm success="Saved" submit={(v: never) => setRetention(v)} defaults={{ months: retention ? String(retention) : "" }} fields={[{ name: "months", label: "Keep history for", type: "select", wide: true, options: opts(MONTHS), hint: "Covers the audit log, workflow runs, finished jobs, sent events, assistant chats, notifications and stored report runs. Older entries are deleted within the hour. Contacts, deals, email, invoices and files are never deleted by this." }]} /></Panel>}
    {owner && <Panel title="Delete this workspace"><p className="mb-3 text-sm">Deletes {ctx.orgName} with all its businesses, contacts, deals, invoices, email and files, for every member. This cannot be undone. Export first if you may need the data.</p><RecordForm submitLabel="Delete workspace" submit={(v: never) => deleteOrganization(v)} onDone={away} defaults={{ name: "" }} fields={[{ name: "name", label: `Type ${ctx.orgName} to confirm`, required: true, wide: true }]} /></Panel>}
    <Panel title="Delete your account"><p className="mb-3 text-sm">Deletes your sign-in and your access to every workspace. Records you made stay with their workspace, without your name as owner. If you are the only owner of a workspace, hand it over or delete it first.</p><RecordForm submitLabel="Delete account" submit={(v: never) => deleteAccount(v)} onDone={async () => { await supabaseBrowser().auth.signOut({ scope: "local" }).catch(() => {}); away(); }} defaults={{ email: "" }} fields={[{ name: "email", label: "Type your email address to confirm", type: "email", required: true, wide: true }]} /></Panel></>;
}

function Mfa({ enrolled }: { enrolled: boolean }) {
  const router = useRouter();
  const [setup, setSetup] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const auth = () => supabaseBrowser().auth.mfa;
  const begin = async () => {
    const { data: old } = await auth().listFactors();
    for (const f of old?.all ?? []) if (f.status !== "verified") await auth().unenroll({ factorId: f.id });
    const { data, error } = await auth().enroll({ factorType: "totp", issuer: "Automojic CRM" });
    if (error) toast.error("Could not start setup. Try again."); else setSetup({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  };
  const verify = async () => { const { error } = await auth().challengeAndVerify({ factorId: setup!.id, code }); if (error) toast.error("That code is not valid."); else { toast.success("Two-factor authentication is on"); setSetup(null); router.refresh(); } };
  const off = async () => { const { data } = await auth().listFactors(); for (const f of data?.totp ?? []) { const { error } = await auth().unenroll({ factorId: f.id }); if (error) return { ok: false as const, error: "Could not turn it off. Sign in again and retry." }; } router.refresh(); return { ok: true as const, data: undefined }; };
  return (
    <Panel title="Two-factor authentication">{enrolled ? <div className="flex items-center justify-between text-sm"><span>On. You enter a code from your authenticator app at each sign-in.</span><ActionButton size="sm" variant="outline" confirm="Turn off two-factor authentication?" run={off}>Turn off</ActionButton></div>
      : setup ? <div className="grid justify-items-start gap-3 text-sm"><p>Scan this with an authenticator app, then enter the 6-digit code.</p><NextImage unoptimized width={176} height={176} src={setup.qr} alt="Setup QR code" className="size-44 rounded-lg bg-white p-2" /><p>Or type this key: <code className="font-mono break-all">{setup.secret}</code></p><div className="flex gap-2"><Input aria-label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} className="w-28" /><Button onClick={() => void verify()}>Turn on</Button></div></div>
        : <div className="flex items-center justify-between text-sm"><span>Off. Add a second step to protect your account.</span><Button size="sm" variant="outline" onClick={() => void begin()}>Set up</Button></div>}</Panel>
  );
}
export function SettingsView({ fields, mfa, retention }: { fields: CustomField[]; mfa: boolean; retention: number | null }) {
  const { ctx } = useApp();
  const can = useCan("settings.manage");
  return (
    <Page title="Settings"><div className="grid max-w-3xl gap-4">
      <Panel title="Your profile"><RecordForm success="Profile saved" submit={(v: never) => A.updateProfile(v)} defaults={{ full_name: ctx.fullName, timezone: ctx.timezone }} fields={[{ name: "full_name", label: "Name" }, { name: "timezone", label: "Time zone", type: "select", options: same([...new Set([ctx.timezone, ...TIMEZONES])]), hint: "Dates and times are shown in this zone." }]} /></Panel>
      <Mfa enrolled={mfa} />
      {can && ctx.orgWide && <Panel title="Organization"><RecordForm success="Organization saved" submit={(v: never) => A.renameOrganization(v)} defaults={{ name: ctx.orgName }} fields={[{ name: "name", label: "Organization name" }]} /></Panel>}
      {can && <Panel title="Custom fields">
        {fields.length > 0 && <ul className="mb-4 divide-y text-sm">{fields.map((f) => <li key={f.id} className="flex items-center gap-3 py-2"><span className="flex-1">{f.label}</span><span className="text-muted-foreground">{f.entity}, {f.type}</span><ActionButton size="sm" variant="ghost" confirm={`Remove "${f.label}"? Values already saved stay in the database but are no longer editable.`} run={() => A.deleteCustomField({ id: f.id })}>Remove</ActionButton></li>)}</ul>}
        <RecordForm key={fields.length} success="Field added" submitLabel="Add field" submit={(v: never) => A.createCustomField(v)} defaults={{ entity: "contact", label: "", type: "text", options: [] }} fields={(v) => [{ name: "label", label: "Label", required: true }, { name: "entity", label: "On", type: "select", options: [{ value: "contact", label: "Contacts" }, { value: "company", label: "Companies" }, { value: "deal", label: "Deals" }] }, { name: "type", label: "Type", type: "select", options: opts({ text: "Text", number: "Number", date: "Date", boolean: "Yes or no", select: "Choice" }) }, ...(v.type === "select" ? [{ name: "options", label: "Choices", type: "list" as const, hint: "One per line" }] : [])]} /></Panel>}
      <DataSettings retention={retention} />
    </div></Page>
  );
}
