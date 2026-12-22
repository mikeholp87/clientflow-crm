import { z } from "zod";
import { LEAD_STATUS, LIFECYCLE, PRIORITY, PROJECT_STATUS } from "./constants";

// The language of workflows and sequences: what can start one, what a step can do, and which facts it can read. Shared by the editor and the worker.
export type Source = "stage" | "member" | "mailbox" | "template" | "target" | "n8n" | "business" | "form";
export type StepField = { name: string; label: string; type?: "text" | "textarea" | "number" | "select" | "email"; options?: Record<string, string>; from?: Source; blank?: string; required?: boolean; hint?: string };
export type StepDef = { label: string; group: string; about: string; fields: StepField[]; outside?: boolean; sequence?: boolean };
export type FlowNode = { id: string; type: string; config: Record<string, string>; x: number; y: number };
export type FlowEdge = { from: string; to: string; when?: "yes" | "no" };
export type Graph = { trigger: string; match: Record<string, string>; config: Record<string, string>; nodes: FlowNode[]; edges: FlowEdge[] };
export const START = "start";

const f = (name: string, label: string, x: Partial<StepField> = {}): StepField => ({ name, label, ...x });
const text = (name: string, label: string, x: Partial<StepField> = {}) => f(name, label, { type: "textarea", ...x });
const ai = f("write", "Written by", { type: "select", options: { text: "The text above", ai: "Claude when AI is on, otherwise the text above" } });
const mail = [f("mailbox_id", "Mailbox", { from: "mailbox", blank: "The conversation's mailbox, or the first one connected" }), f("template_id", "Template", { from: "template", blank: "No template, use the text below" }), f("subject", "Subject"), text("body", "Message", { hint: "Facts such as {{contact.first_name}} are filled in. A missing one stays visible and blocks approval." }), ai, text("goal", "Goal for Claude")];

export type TriggerDef = { label: string; group: string; about: string; match?: StepField[]; config?: StepField[]; gives: string[] };
export const TRIGGERS: Record<string, TriggerDef> = {
  "contact.created": { label: "Contact created", group: "Contacts", about: "A contact was added, imported or created by a booking.", gives: ["contact"] },
  "contact.updated": { label: "Contact updated", group: "Contacts", about: "A contact's details changed.", gives: ["contact"], match: [f("lifecycle_stage", "Only when the lifecycle stage is", { type: "select", options: { "": "Any", ...LIFECYCLE } })] },
  "lead.qualified": { label: "Lead qualified", group: "Contacts", about: "A lead's status became Qualified.", gives: ["contact"] },
  "lead.score_changed": { label: "Lead score changed", group: "Contacts", about: "A lead's score went up or down. Add a condition to act on one range.", gives: ["contact"] },
  "deal.created": { label: "Deal created", group: "Deals", about: "A deal was added.", gives: ["deal", "contact"] },
  "deal.stage_changed": { label: "Deal stage changed", group: "Deals", about: "A deal moved to another stage.", gives: ["deal", "contact"], match: [f("stage_id", "Only when it enters", { from: "stage", blank: "Any stage" }), f("status", "Only when the deal is", { type: "select", options: { "": "In any state", open: "Open", won: "Won", lost: "Lost" } })] },
  "deal.stalled": { label: "Deal went quiet", group: "Deals", about: "An open deal had no activity for a number of days.", gives: ["deal", "contact"], config: [f("days", "Days without activity", { type: "number", required: true })] },
  "email.received": { label: "Email received", group: "Email", about: "A known contact wrote to a connected mailbox.", gives: ["email", "contact"] },
  "email.reply": { label: "Email reply received", group: "Email", about: "A contact answered an email sent from here.", gives: ["email", "contact"] },
  "meeting.booked": { label: "Meeting booked", group: "Meetings", about: "A meeting was added, booked or synced.", gives: ["meeting", "contact"] },
  "meeting.completed": { label: "Meeting completed", group: "Meetings", about: "A meeting was marked as completed.", gives: ["meeting", "contact"] },
  "proposal.sent": { label: "Proposal sent", group: "Sales", about: "A proposal, quote or contract was sent.", gives: ["proposal", "contact"], match: [f("kind", "Only for", { type: "select", options: { "": "Any document", proposal: "Proposals", quote: "Quotes", contract: "Contracts" } })] },
  "proposal.accepted": { label: "Proposal accepted", group: "Sales", about: "The customer accepted a document.", gives: ["proposal", "contact"], match: [f("kind", "Only for", { type: "select", options: { "": "Any document", proposal: "Proposals", quote: "Quotes", contract: "Contracts" } })] },
  "invoice.paid": { label: "Invoice paid", group: "Sales", about: "An invoice was paid in full.", gives: ["invoice", "contact"] },
  "invoice.overdue": { label: "Invoice overdue", group: "Sales", about: "An invoice passed its due date with a balance. Runs once for each invoice.", gives: ["invoice", "contact"] },
  "subscription.created": { label: "Subscription created", group: "Sales", about: "A subscription started.", gives: ["contact"] },
  "subscription.canceled": { label: "Subscription canceled", group: "Sales", about: "A subscription was canceled.", gives: ["contact"] },
  "form.submitted": { label: "Form submitted", group: "Outside", about: "Someone sent a public form. The contact already exists; answers are available as {{payload.budget}} and similar.", gives: ["contact", "payload"], match: [f("form_id", "Only for", { from: "form", blank: "Any form" })] },
  "webhook.received": { label: "Webhook received", group: "Outside", about: "Another system called this workflow's address. Its data is available as {{payload.name}}.", gives: ["payload"] },
  schedule: { label: "Scheduled time", group: "Outside", about: "Runs at set times, in the business's time zone.", gives: [], config: [f("every", "Every", { type: "select", required: true, options: { hour: "Hour", day: "Day", weekday: "Weekday", week: "Week", month: "Month" } }), f("at", "At (24-hour time)", { hint: "For example 09:00" }), f("day", "Day", { type: "number", hint: "For a week, 1 is Monday and 7 is Sunday. For a month, 1 to 28." })] },
  manual: { label: "Started by hand", group: "Outside", about: "Someone starts it for a contact, company or deal.", gives: ["contact", "company", "deal"] },
};

export const STEPS: Record<string, StepDef> = {
  condition: { label: "If / else", group: "Logic", sequence: true, about: "Continues on Yes or No.", fields: [f("field", "Fact", { required: true }), f("op", "Comparison", { required: true }), f("value", "Value")] },
  delay: { label: "Wait", group: "Logic", sequence: true, about: "Pauses the run. Nothing needs to stay open.", fields: [f("amount", "How long", { type: "number", required: true }), f("unit", "Unit", { type: "select", required: true, options: { minutes: "Minutes", hours: "Hours", days: "Days", business_days: "Business days" } })] },
  approval: { label: "Ask for approval", group: "Logic", sequence: true, about: "Waits until a person approves. Rejecting ends the run.", fields: [text("question", "What should they check?", { required: true })] },
  stop: { label: "Stop", group: "Logic", sequence: true, about: "Ends the run here.", fields: [f("reason", "Reason")] },
  create_contact: { label: "Create or update contact", group: "CRM", about: "Finds the contact by email address, or adds one.", fields: [f("email", "Email", { required: true }), f("name", "Full name"), f("company", "Company"), f("website", "Company website"), f("job_title", "Job title")] },
  update_contact: { label: "Update contact", group: "CRM", sequence: true, about: "Changes the lead status or lifecycle stage.", fields: [f("lead_status", "Lead status", { type: "select", options: { "": "Leave as is", ...LEAD_STATUS } }), f("lifecycle_stage", "Lifecycle stage", { type: "select", options: { "": "Leave as is", ...LIFECYCLE } })] },
  create_deal: { label: "Create deal", group: "CRM", about: "Adds a deal for this contact and company.", fields: [f("title", "Title", { required: true }), f("stage_id", "Stage", { from: "stage", blank: "First stage of the first pipeline" }), f("value", "Value", { type: "text", hint: "In the business's currency" }), f("priority", "Priority", { type: "select", options: PRIORITY })] },
  update_deal: { label: "Update deal", group: "CRM", about: "Changes the next action, priority or project status.", fields: [f("next_action", "Next action"), f("next_days", "Due in days", { type: "number" }), f("priority", "Priority", { type: "select", options: { "": "Leave as is", ...PRIORITY } }), f("project_status", "Project status", { type: "select", options: { "": "Leave as is", ...PROJECT_STATUS } })] },
  move_deal: { label: "Change pipeline stage", group: "CRM", about: "Moves the deal.", fields: [f("stage_id", "Stage", { from: "stage", required: true })] },
  create_task: { label: "Create tasks", group: "CRM", sequence: true, about: "One task for each line.", fields: [text("titles", "Tasks, one per line", { required: true }), f("due_days", "Due in days", { type: "number" }), f("assignee_id", "Assigned to", { from: "member", blank: "The record's owner" }), f("priority", "Priority", { type: "select", options: PRIORITY })] },
  assign_owner: { label: "Assign owner", group: "CRM", about: "Sets the owner of the contact and deal.", fields: [f("owner_id", "Owner", { from: "member", required: true })] },
  add_tag: { label: "Add tag", group: "CRM", sequence: true, about: "Tags the contact.", fields: [f("tag", "Tag", { required: true })] },
  remove_tag: { label: "Remove tag", group: "CRM", sequence: true, about: "Removes a tag from the contact.", fields: [f("tag", "Tag", { required: true })] },
  score: { label: "Calculate lead score", group: "CRM", about: "Scores the contact with your scoring rules.", fields: [] },
  notify: { label: "Send internal notification", group: "CRM", sequence: true, about: "Notifies a team member inside the CRM.", fields: [f("user_id", "Who", { from: "member", blank: "The record's owner" }), f("title", "Title", { required: true }), text("body", "Details")] },
  draft_email: { label: "Create email draft", group: "Email", about: "Puts a draft in the inbox and continues. Nothing is sent.", fields: mail },
  send_email: { label: "Send email after approval", group: "Email", sequence: true, about: "Writes a draft, waits until someone approves it in the inbox, then continues once it is sent.", fields: mail },
  sponsorship: { label: "Create sponsorship from email", group: "Sales", about: "Reads the brand, deliverables and budget from the email and opens a sponsorship.", outside: true, fields: [ { ...ai, label: "Read by", options: { text: "Simple text rules", ai: "Claude when AI is on, otherwise simple text rules" } }] },
  draft_proposal: { label: "Create proposal draft", group: "Sales", about: "Writes a proposal draft for the company or deal.", outside: true, fields: [{ ...ai, options: { text: "The standard outline", ai: "Claude when AI is on, otherwise the standard outline" } }] },
  draft_invoice: { label: "Create invoice draft", group: "Sales", about: "Drafts an invoice. A person issues it.", fields: [f("description", "Description", { required: true }), f("amount", "Amount", { hint: "Leave empty to use the deal's value" })] },
  assess: { label: "Check the company's website", group: "Intelligence", about: "Runs a website assessment and waits for the result.", fields: [f("kind", "Check", { type: "select", options: { auto: "VisiScan when connected, otherwise the website check", site: "Website check", visiscan: "VisiScan" } })] },
  recommend: { label: "Recommend services", group: "Intelligence", about: "Turns the assessment's findings into recommendations to review.", outside: true, fields: [] },
  ai: { label: "Run AI analysis", group: "Intelligence", outside: true, about: "Asks Claude about this record. The answer is saved as a note and as {{ai.text}}.", fields: [text("question", "Question", { required: true }), f("otherwise", "When AI is off", { type: "select", options: { skip: "Skip this step", fail: "Stop with an error" } })] },
  webhook: { label: "Call webhook", group: "Outside", outside: true, about: "Sends this record to an approved address.", fields: [f("target_id", "Address", { from: "target", required: true })] },
  n8n: { label: "Start n8n workflow", group: "Outside", outside: true, about: "Sends this record to an approved n8n webhook.", fields: [f("target_id", "n8n webhook", { from: "n8n", required: true })] },
};

type FactType = "text" | "number" | "date" | "yes";
export const FACTS: Record<string, { label: string; type: FactType; options?: Record<string, string>; from?: Source }> = {
  "contact.first_name": { label: "Contact: first name", type: "text" }, "contact.last_name": { label: "Contact: last name", type: "text" }, "contact.email": { label: "Contact: email", type: "text" }, "contact.job_title": { label: "Contact: job title", type: "text" },
  "contact.tags": { label: "Contact: tags", type: "text" }, "contact.lead_score": { label: "Contact: lead score", type: "number" }, "contact.lead_status": { label: "Contact: lead status", type: "text", options: LEAD_STATUS }, "contact.lifecycle_stage": { label: "Contact: lifecycle stage", type: "text", options: LIFECYCLE },
  "company.name": { label: "Company: name", type: "text" }, "company.website": { label: "Company: website", type: "text" }, "company.industry": { label: "Company: industry", type: "text" },
  "deal.title": { label: "Deal: title", type: "text" }, "deal.value": { label: "Deal: value", type: "number" }, "deal.stage_id": { label: "Deal: pipeline stage", type: "text", from: "stage" }, "deal.status": { label: "Deal: status", type: "text", options: { open: "Open", won: "Won", lost: "Lost" } }, "deal.expected_close_on": { label: "Deal: expected close date", type: "date" },
  "business.id": { label: "Business", type: "text", from: "business" }, "business.name": { label: "Business: name", type: "text" },
  "email.subject": { label: "Email: subject", type: "text" }, "email.body": { label: "Email: text", type: "text" }, "meeting.title": { label: "Meeting: title", type: "text" }, "meeting.starts_at": { label: "Meeting: start", type: "date" },
  "proposal.title": { label: "Proposal: title", type: "text" }, "proposal.status": { label: "Proposal: status", type: "text", options: { draft: "Draft", sent: "Sent", accepted: "Accepted", declined: "Declined" } },
  "invoice.number": { label: "Invoice: number", type: "text" }, "invoice.balance": { label: "Invoice: balance", type: "number" }, "invoice.due_on": { label: "Invoice: due date", type: "date" }, "invoice.link": { label: "Invoice: customer link", type: "text" },
  "assessment.gaps": { label: "Assessment: items not seen", type: "number" }, "assessment.report": { label: "Assessment: report link", type: "text" }, "sponsorship.budget": { label: "Sponsorship: offered amount", type: "number" }, "ai.text": { label: "AI analysis: answer", type: "text" },
  "activity.replied": { label: "Contact replied since the run started", type: "yes" }, "activity.met": { label: "Meeting booked since the run started", type: "yes" }, "activity.last_at": { label: "Last activity with the contact", type: "date" },
};
/** Anything the caller of a webhook sent is available under this prefix. */
export const factType = (key: string): FactType | null => FACTS[key]?.type ?? (/^payload\.[\w.]{1,80}$/.test(key) ? "text" : null);
export const OPS: Record<string, { label: string; for: FactType[]; unary?: boolean }> = {
  eq: { label: "is", for: ["text", "number"] }, neq: { label: "is not", for: ["text", "number"] }, contains: { label: "contains any of (comma separated)", for: ["text"] }, lacks: { label: "contains none of (comma separated)", for: ["text"] },
  gt: { label: "is more than", for: ["number"] }, lt: { label: "is less than", for: ["number"] }, older: { label: "is more than this many days ago", for: ["date"] }, within: { label: "is within this many days from now", for: ["date"] },
  yes: { label: "is true", for: ["yes"], unary: true }, no: { label: "is false", for: ["yes"], unary: true }, set: { label: "is known", for: ["text", "number", "date"], unary: true }, unset: { label: "is not known", for: ["text", "number", "date"], unary: true },
};
export type Facts = Record<string, string | number | boolean | Date | null | undefined>;
const DAY = 864e5;
/** A missing fact only matches "is not known", "is not" and "contains none of", so an unknown number is never treated as zero. */
export function check(facts: Facts, c: { field?: string; op?: string; value?: string }, now = Date.now()): boolean {
  const v = facts[c.field ?? ""], want = (c.value ?? "").trim(), known = v !== null && v !== undefined && v !== "";
  const low = String(v ?? "").toLowerCase(), any = () => want.toLowerCase().split(",").map((x) => x.trim()).filter(Boolean).some((x) => low.includes(x));
  switch (c.op) {
    case "set": return known;
    case "unset": return !known;
    case "yes": return v === true;
    case "no": return v !== true;
    case "eq": return known && (typeof v === "number" ? v === Number(want) : low === want.toLowerCase());
    case "neq": return !known || (typeof v === "number" ? v !== Number(want) : low !== want.toLowerCase());
    case "contains": return known && any();
    case "lacks": return !known || !any();
    case "gt": return known && Number(v) > Number(want);
    case "lt": return known && Number(v) < Number(want);
    case "older": return known && now - new Date(v as string).getTime() > Number(want) * DAY;
    case "within": { const d = known ? new Date(v as string).getTime() - now : NaN; return d >= 0 && d <= Number(want) * DAY; }
    default: return false;
  }
}
/** keep: leave an unknown name visible, so email approval refuses the message instead of sending a gap. */
export function render(template: string, facts: Facts, keep = false): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (whole, k: string) => { const v = facts[k]; return v === null || v === undefined || v === "" ? (keep ? whole : "") : v instanceof Date ? v.toISOString().slice(0, 10) : String(v); });
}

const short = z.record(z.string().max(60), z.string().max(20_000)).refine((o) => Object.keys(o).length <= 30);
const nodeId = z.string().regex(/^[\w-]{1,40}$/);
export const graphInput = z.object({
  trigger: z.string().max(60), match: short, config: short,
  nodes: z.array(z.object({ id: nodeId, type: z.string().refine((t) => t in STEPS, "Unknown step"), config: short, x: z.number().finite(), y: z.number().finite() })).max(60, "Use 60 steps or fewer"),
  edges: z.array(z.object({ from: nodeId, to: nodeId, when: z.enum(["yes", "no"]).optional() })).max(120),
});
export const next = (g: Graph, from: string, when?: "yes" | "no") => g.edges.find((e) => e.from === from && e.when === when)?.to ?? null;

/** Everything that would stop this from running. An empty list means it can be published. */
export function problems(g: Graph, kind: "workflow" | "sequence"): { node?: string; message: string }[] {
  const out: { node?: string; message: string }[] = [], t = TRIGGERS[g.trigger], byId = new Map(g.nodes.map((n) => [n.id, n]));
  if (!t) out.push({ message: "Choose what starts it." });
  else if (kind === "sequence" && g.trigger !== "manual") out.push({ message: "A sequence is started by adding contacts." });
  for (const c of t?.config ?? []) if (c.required && !g.config[c.name]?.trim()) out.push({ node: START, message: `Fill in "${c.label}".` });
  if (g.trigger === "schedule") {
    if (g.config.at && !/^([01]\d|2[0-3]):[0-5]\d$/.test(g.config.at)) out.push({ node: START, message: "Write the time as 09:00." });
    const day = Number(g.config.day || 1), top = g.config.every === "week" ? 7 : 28;
    if (["week", "month"].includes(g.config.every) && !(Number.isInteger(day) && day >= 1 && day <= top)) out.push({ node: START, message: `Choose a day from 1 to ${top}.` });
  }
  if (g.trigger === "deal.stalled" && !(Number(g.config.days) >= 1 && Number(g.config.days) <= 3650)) out.push({ node: START, message: "Enter at least 1 day." });
  if (byId.size !== g.nodes.length || byId.has(START)) out.push({ message: "Two steps have the same id." });
  if (!next(g, START)) out.push({ node: START, message: "Connect the start to a first step." });
  const seen = new Set<string>(), used = new Set<string>();
  for (const e of g.edges) {
    const key = `${e.from}:${e.when ?? ""}`, from = byId.get(e.from);
    if ((e.from !== START && !from) || !byId.has(e.to)) out.push({ message: "A connection leads to a step that no longer exists." });
    else if ((from?.type === "condition") !== !!e.when) out.push({ node: e.from, message: "Only an If / else step has Yes and No." });
    if (used.has(key)) out.push({ node: e.from, message: "This step has two next steps. Use an If / else to choose between them." });
    used.add(key);
  }
  // Each step runs at most once per run, so a loop could never do what it seems to promise.
  const walk = (id: string, path: Set<string>) => {
    if (path.has(id)) { if (!out.some((p) => p.message.startsWith("The steps form"))) out.push({ node: id, message: "The steps form a loop." }); return; }
    if (seen.has(id)) return; seen.add(id);
    const p = new Set(path).add(id); for (const e of g.edges) if (e.from === id) walk(e.to, p);
  };
  walk(START, new Set());
  for (const n of g.nodes) {
    const d = STEPS[n.type];
    if (!seen.has(n.id)) out.push({ node: n.id, message: `"${d.label}" is not connected.` });
    if (kind === "sequence" && !d.sequence) out.push({ node: n.id, message: `"${d.label}" cannot be used in a sequence.` });
    for (const c of d.fields) if (c.required && !n.config[c.name]?.trim()) out.push({ node: n.id, message: `Fill in "${c.label}".` });
    if (n.type === "delay" && !(Number(n.config.amount) > 0 && Number(n.config.amount) <= 1000)) out.push({ node: n.id, message: "Wait for more than 0 and at most 1000." });
    if (n.type === "condition" && n.config.field && n.config.op) {
      const kindOf = factType(n.config.field), op = OPS[n.config.op];
      if (!kindOf || !op?.for.includes(kindOf)) out.push({ node: n.id, message: "This comparison does not fit the chosen fact." });
      else if (!op.unary && !n.config.value?.trim()) out.push({ node: n.id, message: "Enter a value to compare with." });
      else if (!op.unary && kindOf !== "text" && !Number.isFinite(Number(n.config.value))) out.push({ node: n.id, message: "Enter a number." });
    }
    if ((n.type === "draft_email" || n.type === "send_email") && !n.config.template_id && !(n.config.subject?.trim() && n.config.body?.trim())) out.push({ node: n.id, message: "Choose a template, or write a subject and a message." });
  }
  return out;
}
/** Skips Saturdays and Sundays. Public holidays are not known here. */
export function addBusinessDays(from: Date, days: number, tz: string): Date {
  const weekday = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(d);
  let d = from;
  for (let left = Math.ceil(days); left > 0;) { d = new Date(d.getTime() + DAY); if (!["Sat", "Sun"].includes(weekday(d))) left--; }
  return d;
}

// ---------------------------------------------------------------- templates
type Draft = [type: string, config: Record<string, string>] | { if: Record<string, string>; yes: Draft[]; no?: Draft[] };
/** Settings every step has. Only failures where nothing can have happened yet are tried again. */
export const ON_FAILURE: StepField[] = [f("retries", "Tries after a temporary failure", { type: "select", options: { "": "2 more tries", "0": "None", "1": "1 more try", "5": "5 more tries" } }), f("on_error", "If it still fails", { type: "select", options: { "": "Stop and notify", continue: "Continue with the next step" } })];
/** Lays steps out top to bottom; the Yes branch goes left and the No branch right. After a branch, steps continue inside it. */
export function build(trigger: string, steps: Draft[], x: Partial<Graph> = {}): Graph {
  const g: Graph = { trigger, match: {}, config: {}, nodes: [], edges: [], ...x };
  const add = (list: Draft[], from: string, col: number, row: number, when?: "yes" | "no") => {
    for (const s of list) {
      const id = `s${g.nodes.length + 1}`, branch = !Array.isArray(s);
      g.nodes.push({ id, type: branch ? "condition" : s[0], config: branch ? s.if : s[1], x: col * 280, y: row * 120 });
      g.edges.push({ from, to: id, ...(when ? { when } : {}) }); from = id; when = undefined; row++;
      if (branch) { add(s.yes, id, col - (s.no?.length ? 0.6 : 0), row, "yes"); if (s.no?.length) add(s.no, id, col + 0.6, row, "no"); return; }
    }
  };
  add(steps, START, 0, 1);
  return g;
}
const reply = (subject: string, body: string, goal: string) => ({ subject, body, write: "ai", goal });
export type FlowTemplate = { name: string; description: string; kind: "workflow" | "sequence"; graph: Graph };
export const FLOW_TEMPLATES: Record<string, FlowTemplate> = {
  consulting_lead: { kind: "workflow", name: "New consulting lead", description: "An inquiry arrives by webhook: save the contact, open an opportunity, score it, plan the follow-up and draft a reply.", graph: build("webhook.received", [
    ["create_contact", { email: "{{payload.email}}", name: "{{payload.name}}", company: "{{payload.company}}", website: "{{payload.website}}" }],
    ["create_deal", { title: "Consulting inquiry from {{contact.first_name}} {{contact.last_name}}", priority: "high" }], ["score", {}],
    ["create_task", { titles: "Follow up on the consulting inquiry from {{contact.first_name}}", due_days: "1", priority: "high" }],
    ["notify", { title: "New consulting inquiry", body: "{{contact.first_name}} {{contact.last_name}}, {{company.name}}. Lead score {{contact.lead_score}}." }],
    ["draft_email", reply("Thanks for getting in touch", "Hi {{contact.first_name}},\n\nThank you for your message. I would like to understand what you want to achieve before suggesting anything.\n\nWhat would make this project a success for you?\n\n{{signature}}", "Thank them for the inquiry and ask one or two questions that help qualify it.")]]) },
  sponsorship_inquiry: { kind: "workflow", name: "Sponsorship inquiry", description: "An email mentions a sponsorship: read the brand, deliverables and budget, open a sponsorship and draft an answer.", graph: build("email.received", [
    { if: { field: "email.body", op: "contains", value: "sponsor, brand deal, paid partnership, paid collaboration" }, yes: [["sponsorship", { write: "ai" }], ["create_task", { titles: "Prepare the negotiation with {{company.name}}", due_days: "2", priority: "high" }],
      ["draft_email", reply("Re: {{email.subject}}", "Hi {{contact.first_name}},\n\nThank you for thinking of us. Could you share the product, the deliverables you have in mind, your timing and your budget?\n\n{{signature}}", "Thank the sponsor and ask for whatever is missing: product, deliverables, usage rights, timing and budget. Do not name a price.")]] }]) },
  website_assessment: { kind: "workflow", name: "Website assessment", description: "Start it for a company: check the website, recommend services and draft an email with the findings.", graph: build("manual", [
    { if: { field: "company.website", op: "set", value: "" }, yes: [["assess", { kind: "auto" }], ["recommend", {}], ["notify", { title: "Website assessment ready: {{company.name}}", body: "{{assessment.gaps}} items to look at. Report: {{assessment.report}}" }],
      ["draft_email", reply("Your website", "Hi {{contact.first_name}},\n\nI looked at {{company.website}} and noted a few things that may be worth improving. Would you like me to walk you through them?\n\n{{signature}}", "Offer to walk them through the website check, mentioning at most two findings.")]],
      no: [["notify", { title: "No website to assess", body: "Add a website to {{company.name}} and start again." }]] }]) },
  proposal_follow_up: { kind: "workflow", name: "Proposal follow-up", description: "Three business days after a proposal is sent, draft a follow-up unless they answered or accepted.", graph: build("proposal.sent", [
    ["delay", { amount: "3", unit: "business_days" }], { if: { field: "proposal.status", op: "eq", value: "sent" }, yes: [{ if: { field: "activity.replied", op: "no", value: "" }, yes: [
      ["draft_email", reply("Following up on {{proposal.title}}", "Hi {{contact.first_name}},\n\nHave you had a chance to look at the proposal? I am happy to answer questions or adjust it.\n\n{{signature}}", "Follow up on the proposal without pressure and offer to answer questions.")],
      ["notify", { title: "Proposal follow-up ready", body: "{{contact.first_name}} has not answered {{proposal.title}}. A draft is in the inbox." }]] }] }], { match: { kind: "proposal" } }) },
  onboarding: { kind: "workflow", name: "Customer onboarding", description: "A deal is won: mark the customer, start the project, add the checklist and prepare a welcome email.", graph: build("deal.stage_changed", [
    ["update_contact", { lifecycle_stage: "customer" }], ["update_deal", { project_status: "in_progress" }],
    ["create_task", { titles: "Schedule the kickoff call\nCollect access and materials\nAgree the first milestone\nCheck that the first payment has arrived", due_days: "3" }],
    ["draft_email", reply("Welcome", "Hi {{contact.first_name}},\n\nWelcome, and thank you for choosing {{business.name}}. The next step is a short kickoff call. Which times suit you this week?\n\n{{signature}}", "Welcome the new client and ask for times for a kickoff call.")],
    ["delay", { amount: "7", unit: "days" }], ["create_task", { titles: "Check in with {{contact.first_name}} after the first week", due_days: "1" }]], { match: { status: "won" } }) },
  overdue_invoice: { kind: "workflow", name: "Overdue invoice", description: "Once for each overdue invoice: check it is still unpaid, draft a reminder and tell the owner.", graph: build("invoice.overdue", [
    { if: { field: "invoice.balance", op: "gt", value: "0" }, yes: [["draft_email", { subject: "Reminder: invoice {{invoice.number}}", body: "Hi {{contact.first_name}},\n\nInvoice {{invoice.number}} was due on {{invoice.due_on}}. You can see it here:\n{{invoice.link}}\n\nIf you have already paid, please ignore this message.\n\n{{signature}}", write: "text" }],
      ["notify", { title: "Invoice {{invoice.number}} is overdue", body: "A reminder draft is waiting in the inbox." }]] }]) },
  stalled_deal: { kind: "workflow", name: "Stalled deal recovery", description: "An open deal goes quiet: summarize it, suggest a next step, add a task and draft an email.", graph: build("deal.stalled", [
    ["ai", { question: "Summarize where this deal stands from the emails and notes, then suggest one next action.", otherwise: "skip" }],
    ["create_task", { titles: "Restart the conversation about {{deal.title}}", due_days: "1", priority: "high" }],
    ["draft_email", reply("Checking in", "Hi {{contact.first_name}},\n\nI wanted to check in about {{deal.title}}. Is this still a priority for you?\n\n{{signature}}", "Check in politely and make it easy to answer with one line.")]], { config: { days: "14" } }) },
  outreach: { kind: "sequence", name: "Three-step introduction", description: "Two follow-ups after a first email. Each one waits for approval, and it stops when the contact answers or books a meeting.", graph: build("manual", [
    ["send_email", { subject: "A question about {{company.name}}", body: "Hi {{contact.first_name}},\n\nI help companies like {{company.name}} save time on repeated work. Is there one task you would like to stop doing by hand?\n\n{{signature}}", write: "text" }], ["delay", { amount: "3", unit: "business_days" }],
    ["send_email", { subject: "One idea for {{company.name}}", body: "Hi {{contact.first_name}},\n\nI am following up on my last email. Would a short call be useful?\n\n{{signature}}", write: "text" }], ["delay", { amount: "5", unit: "business_days" }],
    ["send_email", { subject: "Closing the loop", body: "Hi {{contact.first_name}},\n\nThis is my last note for now. If the timing improves, just reply to this email.\n\n{{signature}}", write: "text" }],
    ["create_task", { titles: "Decide what to do with {{contact.first_name}} {{contact.last_name}} after the sequence", due_days: "2" }]]) },
};
/** Finds a budget and deliverables in plain text. A word list on purpose: it reports only what the email literally says. */
export function readSponsorEmail(body: string): { budget: number | null; currency: string | null; deliverables: string[] } {
  const m = /(US\$|USD|\$|EUR|€|GBP|£)\s?(\d[\d,]*(?:\.\d{1,2})?)\s?(k\b)?/i.exec(body), n = m ? Number(m[2].replace(/,/g, "")) * (m[3] ? 1000 : 1) : NaN;
  const list: [RegExp, string][] = [[/dedicated video/i, "Dedicated video"], [/\bintegrat/i, "Integrated mention"], [/\bshorts?\b/i, "YouTube Short"], [/newsletter/i, "Newsletter placement"], [/community post/i, "Community post"], [/\b(instagram|reels?)\b/i, "Instagram post"], [/link in (the )?description/i, "Link in the description"]];
  return { budget: Number.isFinite(n) && n > 0 ? n : null, currency: m ? { "$": "USD", "US$": "USD", USD: "USD", "€": "EUR", EUR: "EUR", "£": "GBP", GBP: "GBP" }[m[1].toUpperCase()] ?? null : null, deliverables: list.filter(([r]) => r.test(body)).map(([, l]) => l) };
}
