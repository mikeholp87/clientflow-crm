// Demonstration data in its own organization, flagged is_demo. Names are fictional; addresses use reserved .example domains.
import { analyze } from "../src/server/revenue/site";
import { createClient } from "@supabase/supabase-js";
import { sql, withUser, type Tx } from "@/server/db";
import { createContact, upsertTag, type Scope } from "@/server/crm/contacts";
import { createCompany, createDeal, createTask, listPipelines, move } from "@/server/crm/records";
import { companyInput, contactInput, dealInput, taskInput } from "@/lib/schemas";
import { DEFAULT_PIPELINES, DEFAULT_SOURCES, INITIAL_BUSINESSES } from "@/lib/constants";
import type { Line } from "@/lib/billing";
import { createInvoice } from "@/server/sales/billing";
import { slugify, toLocal } from "@/lib/format";
import { FLOW_TEMPLATES } from "@/lib/flow";
import { FORM_TEMPLATES, readAnswers, type FormField } from "@/lib/forms";
import { submitForm } from "@/server/marketing";
import { testWorkflow } from "@/server/automation/run";

const EMAIL = "demo@automojic.example", PASSWORD = process.env.DEMO_PASSWORD ?? "demo-password-local";
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T,>(l: readonly T[]) => l[Math.floor(rnd() * l.length)];
const FIRST = ["Avery", "Blake", "Carmen", "Devon", "Elena", "Farid", "Greta", "Hugo", "Imani", "Jonas", "Kaya", "Liam", "Mira", "Nadia", "Omar", "Priya", "Quinn", "Rosa", "Somchai", "Tessa"];
const LAST = ["Abara", "Birch", "Castellan", "Dovrin", "Eastwick", "Fennimore", "Galloway", "Hartwell", "Ibsen", "Juniper"];
const CO_A = ["Northwind", "Bluebird", "Copperline", "Driftwood", "Evergreen", "Foxglove", "Granite", "Harborview"], CO_B = ["Dental", "Logistics", "Studios", "Roofing", "Software"];
const INDUSTRY: Record<string, string> = { Dental: "Healthcare", Logistics: "Logistics", Studios: "Media", Roofing: "Construction", Software: "Software" };

async function main() {
  if (process.env.APP_ENV !== "development") throw new Error("Seeding only runs with APP_ENV=development");
  const auth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } }).auth.admin;
  const { data: made, error } = await auth.createUser({ email: EMAIL, password: PASSWORD, email_confirm: true, user_metadata: { full_name: "Demo Owner" } });
  if (error) throw new Error(error.code === "email_exists" ? "Demonstration data already exists. Run pnpm db:reset --yes first." : error.message);
  const userId = made.user.id;
  const later = await withUser(userId, async (tx: Tx) => {
    const [{ org }] = await tx`select app.create_organization('Demo Workspace') as org`;
    await tx`select app.mark_demo(${org})`;
    await tx`update profiles set timezone = 'America/New_York' where id = ${userId}`;
    for (const b of INITIAL_BUSINESSES) await tx`insert into businesses ${tx({ org_id: org, name: b.name, slug: slugify(b.name), color: b.color, description: b.description, timezone: "America/New_York" })}`;
    for (const s of DEFAULT_SOURCES) await tx`insert into lead_sources (org_id, name) values (${org}, ${s})`;
    for (const [position, p] of DEFAULT_PIPELINES.entries()) {
      const [{ id }] = await tx`insert into pipelines (org_id, name, position) values (${org}, ${p.name}, ${position}) returning id`;
      await tx`insert into pipeline_stages ${tx(p.stages.map((s, i) => ({ ...s, org_id: org, pipeline_id: id, position: i, color: s.kind === "won" ? "#16A34A" : s.kind === "lost" ? "#DC2626" : "#2563EB" })))}`;
    }
    const businesses = [...(await tx`select * from businesses where org_id = ${org} order by name`)] as unknown as Scope["businesses"];
    const ctx: Scope = { orgId: org, userId, timezone: "America/New_York", businessId: null, businesses };
    const sources = await tx`select id from lead_sources where org_id = ${org}`, pipes = await listPipelines(tx, org);
    const biz = (n: string) => businesses.find((b) => b.name === n)!.id;
    const companies: { id: string; name: string }[] = [], contacts: { id: string; name: string; company: string }[] = [];
    for (let i = 0; i < 40; i++) {
      const b = CO_B[i % 5], name = `${CO_A[Math.floor(i / 5)]} ${b}`;
      companies.push({ name, id: await createCompany(tx, ctx, companyInput.parse({ name, website: `https://${slugify(name)}.example`, industry: INDUSTRY[b], employee_range: pick(["1-10", "11-50", "51-200"]), city: pick(["Austin", "Denver", "Bangkok", "Leeds"]), owner_id: userId, source_id: pick(sources).id, business_ids: [pick(businesses).id] })) });
    }
    for (let i = 0; i < 100; i++) {
      const first = FIRST[i % 20], last = LAST[Math.floor(i / 20) * 2 + (i % 2)], co = companies[i % 40];
      const id = await createContact(tx, ctx, contactInput.parse({ first_name: first, last_name: last, emails: [`${slugify(first)}.${slugify(last)}.${i}@${slugify(co.name)}.example`], phones: [`+1 555 01${String(i).padStart(2, "0")}`], company_id: co.id, job_title: pick(["Founder", "Operations Lead", "Marketing Director", "Office Manager"]),
        lifecycle_stage: pick(["lead", "lead", "mql", "sql", "subscriber", "opportunity"]), lead_status: pick(["new", "working", "qualified", "nurture"]), source_id: pick(sources).id, owner_id: userId, business_ids: [...new Set([pick(businesses).id, pick(businesses).id])], next_follow_up_at: i % 9 === 0 ? toLocal(new Date(Date.now() + (rnd() - 0.6) * 6 * 864e5), ctx.timezone) : null }));
      await tx`update contacts set created_at = now() - make_interval(days => ${Math.floor(rnd() * 80)}) where id = ${id}`;
      contacts.push({ id, name: `${first} ${last}`, company: co.id });
    }
    for (const [i, t] of ["Newsletter", "Podcast guest", "Priority"].entries()) { const tag = await upsertTag(tx, org, t); for (const c of contacts.filter((_, n) => n % 7 === i)) await tx`insert into entity_tags (org_id, tag_id, contact_id) values (${org}, ${tag}, ${c.id})`; }
    const WHAT: Record<string, [string, string, number]> = { "AI Consulting": ["Be Remote Consulting", "AI strategy engagement", 7500], "Automation Projects": ["Automojic", "Workflow automation build", 4200], "YouTube Sponsorships": ["AI Automation Station", "Video sponsorship", 2500], "SaaS Sales": ["TubeAnalytics", "Team plan", 0], Coaching: ["AI Income Lab", "Coaching package", 1800], "Agency Partnerships": ["VisiScan", "Reseller partnership", 3000] };
    // 30 open and 15 closed. Ten of them are sponsorships.
    for (let i = 0; i < 45; i++) {
      const pipe = i < 10 ? pipes[2] : pipes[[0, 1, 3, 4, 5][i % 5]], [b, what, base] = WHAT[pipe.name], c = contacts[(i * 7) % 100], closed = i >= 7 && i < 10 || i >= 33;
      const open = pipe.stages.filter((s) => s.kind === "open"), co = companies.find((x) => x.id === c.company)!;
      const id = await createDeal(tx, ctx, dealInput.parse({ title: `${co.name}: ${what}`, business_id: biz(b), pipeline_id: pipe.id, stage_id: open[0].id, company_id: c.company, primary_contact_id: c.id, owner_id: userId, source_id: pick(sources).id, value: String(base ? base + Math.floor(rnd() * 10) * 250 : 0), recurring: pipe.name === "SaaS Sales" ? "99" : "0", currency: i % 11 === 0 ? "EUR" : "USD", priority: pick(["low", "medium", "high"]), expected_close_on: new Date(Date.now() + (rnd() * 60 - 5) * 864e5).toISOString().slice(0, 10), next_action: i % 4 ? pick(["Send proposal", "Book discovery call", "Confirm scope"]) : null }));
      const target = closed ? pipe.stages.find((s) => s.kind === (i % 3 ? "won" : "lost"))! : pick(open);
      if (target.id !== open[0].id) await move(tx, ctx, { id, stage_id: target.id, lost_reason: target.kind === "lost" ? pick(["Price", "Timing", "No response"]) : null });
      const age = 10 + Math.floor(rnd() * 50);
      await tx`update deals set created_at = now() - make_interval(days => ${age}), last_activity_at = now() - make_interval(days => ${i % 5 === 0 ? 20 : 2}), stage_entered_at = now() - make_interval(days => ${Math.min(age, 6)}), closed_at = case when closed_at is not null then now() - make_interval(days => ${Math.floor(rnd() * 9)}) end where id = ${id}`;
    }
    for (let i = 0; i < 20; i++) { const c = pick(contacts); await createTask(tx, ctx, taskInput.parse({ title: `${pick(["Follow up with", "Send notes to", "Call", "Prepare for"])} ${c.name}`, due_at: toLocal(new Date(Date.now() + (rnd() * 10 - 4) * 864e5), ctx.timezone), priority: pick(["low", "medium", "high"]), assignee_id: userId, contact_id: c.id, business_id: pick(businesses).id })); }
    for (let i = 0; i < 10; i++) { const c = pick(contacts), start = new Date(Math.round((Date.now() + (i - 4) * 1.4 * 864e5) / 18e5) * 18e5); await tx`insert into meetings ${tx({ org_id: org, business_id: pick(businesses).id, contact_id: c.id, title: `Intro meeting with ${c.name}`, starts_at: start, ends_at: new Date(start.getTime() + 18e5), status: i < 4 ? "completed" : "scheduled" })}`; }
    // Findings come from the real checker, run on invented pages. Nothing is fetched.
    const demoPage = (i: number, name: string) => `<html><head><title>${name}</title>${i % 2 ? '<meta name="viewport" content="width=device-width">' : ""}${i % 3 ? "" : '<meta name="description" content="Example description">'}</head><body><h1>${name}</h1><p>${"Example text for a demonstration company. ".repeat(8)}</p>${i % 2 ? '<a href="mailto:info@business.example">Email</a>' : ""}</body></html>`;
    for (let i = 0; i < 5; i++) { const c = companies[i], r = analyze(`https://${slugify(c.name)}.example/`, demoPage(i, c.name), "User-agent: *\nAllow: /"); await tx`insert into assessments (org_id, business_id, company_id, kind, url, status, findings, limits, completed_at) values (${org}, ${businesses[i % businesses.length].id}, ${c.id}, 'site', ${r.url}, 'completed', ${tx.json(r.findings)}, ${tx.json(["Demonstration data. No website was checked.", ...r.limits])}, now() - make_interval(days => ${i}))`; }
    const day = (n: number) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), line = (description: string, price: number): Line => ({ product_id: null, description, quantity: 1, unit_minor: price * 100, discount_bp: 0, tax_bp: 0, interval: null });
    await tx`insert into products ${tx(([["Be Remote Consulting", "AI strategy workshop", "AI consulting", "package", null, 250000], ["Automojic", "Workflow automation build", "AI automation development", "one_time", null, 420000], ["Automojic", "Automation support", "Monthly retainers", "recurring", "month", 90000], ["AI Search Mastery", "AI search visibility assessment", "AI search visibility assessment", "one_time", null, 120000], ["AI Automation Station", "60-second integration", "Sponsorship packages", "package", null, 200000], ["AI Income Lab", "Coaching session", "Business coaching", "hourly", null, 15000]] as const).map(([b, name, category, pricing, interval, unit_minor]) => ({ org_id: org, business_id: biz(b), name, category, pricing, interval, unit_minor, currency: "USD" })))}`;
    const invoice = async (b: string, company: string, items: Line[], due: number | null, issue: boolean) => { const id = await createInvoice(tx, org, { business_id: biz(b), company_id: company, contact_id: null, currency: "USD", due_on: due === null ? null : day(due), note: "", items }); if (issue) await tx`select app.issue_invoice(${id})`; return id; };
    const pay = (id: string, b: string, amount: number, ago: number) => tx`insert into payments (org_id, business_id, invoice_id, amount_minor, currency, method, received_at) values (${org}, ${biz(b)}, ${id}, ${amount * 100}, 'USD', 'bank_transfer', now() - make_interval(days => ${ago}))`;
    // 10 invoices: 2 drafts, 4 paid, 1 partly paid, 2 overdue, 1 open.
    const made10: string[] = [];
    for (let i = 0; i < 10; i++) { const b = ["Automojic", "Be Remote Consulting", "AI Automation Station"][i % 3], price = [4200, 2500, 2000][i % 3], id = await invoice(b, companies[i].id, [line(["Workflow automation build", "AI strategy workshop", "Sponsored video"][i % 3], price)], i === 7 || i === 8 ? -9 : 14, i > 1); made10.push(id); if (i >= 2 && i <= 5) await pay(id, b, price, i * 3); if (i === 6) await pay(id, b, price / 2, 2); }
    await tx`insert into subscriptions ${tx(([["Automojic", "Automation support", 90000, "month", 20], ["TubeAnalytics", "Studio plan", 4900, "month", 12], ["VisiScan", "Agency plan", 118800, "year", 200]] as const).map(([b, name, amount_minor, interval, n], i) => ({ org_id: org, business_id: biz(b), company_id: companies[i + 10].id, name, amount_minor, currency: "USD", interval, started_on: day(-60), renews_on: day(n) })))}`;
    const FORMAT = ["integration_60", "dedicated", "short", "integration_90", "newsletter"], STATUS = ["inquiry", "inquiry", "negotiating", "negotiating", "agreed", "in_production", "published", "completed", "completed", "declined"];
    for (let i = 0; i < 10; i++) {
      const c = contacts[i * 3], co = companies.find((x) => x.id === c.company)!, agreed = i >= 4 && i <= 8, value = 150000 + i * 25000, linked = i === 7 ? made10[2] : i === 8 ? made10[5] : null;
      const [{ id }] = await tx`insert into sponsorships ${tx({ org_id: org, business_id: biz("AI Automation Station"), company_id: co.id, contact_id: c.id, title: `${co.name} sponsorship`, channel: i % 2 ? "AI Automation Station" : "AI Income Lab", format: FORMAT[i % 5], status: STATUS[i], currency: "USD", proposed_minor: value, agreed_minor: agreed ? value : null, inquiry: i < 4 ? `Hello, ${co.name} would like to sponsor a video next month. What do you charge?` : "", publish_due: day(7 + i * 3), published_on: i >= 6 && i <= 8 ? day(-10) : null, invoice_id: linked })} returning id`;
      if (agreed) await tx`insert into sponsorship_deliverables ${tx([{ org_id: org, sponsorship_id: id, label: "Script for approval", due_on: day(i), done_at: i > 5 ? new Date() : null }, { org_id: org, sponsorship_id: id, label: "Published video", due_on: day(i + 7), done_at: i > 5 ? new Date() : null }])}`;
    }
    await tx`insert into email_templates ${tx([{ org_id: org, name: "First reply", subject: "Your inquiry to {{business}}", body: "Hi {{first_name}},\n\nThanks for getting in touch. You can pick a time here: {{booking_link}}\n\n{{signature}}" }, { org_id: org, name: "Follow-up", subject: "Following up", body: "Hi {{first_name}},\n\nDid you have a chance to look at this?\n\n{{signature}}" }])}`;
    // Added last, so creating the records above starts nothing. Two stay drafts. A demonstration workspace never sends email or calls other systems.
    for (const [i, key] of (["onboarding", "overdue_invoice", "stalled_deal", "consulting_lead", "sponsorship_inquiry", "outreach"] as const).entries()) {
      const t = FLOW_TEMPLATES[key], [{ id }] = await tx`insert into workflows (org_id, kind, name, description, template, draft) values (${org}, ${t.kind}, ${t.name}, ${t.description}, ${key}, ${tx.json(t.graph as never)}) returning id`;
      if (i === 0) await testWorkflow(tx, ctx, { workflow_id: id, contact_id: contacts[0].id, company_id: contacts[0].company, deal_id: null, payload: null });
      if (i < 3 || i === 5) await tx`select app.publish_workflow(${id})`;
      if (i === 1 || i === 2) await tx`select app.set_workflow_status(${id}, false)`; // Both write email, and a demonstration has no mailbox.
    }
    // Marketing and support.
    const [site] = await tx`select id from lead_sources where org_id = ${org} and name = 'Website form'`, forms: { id: string; fields: FormField[] }[] = [];
    for (const [b, key] of [["Be Remote Consulting", "consulting"], ["AI Search Mastery", "visibility"], ["AI Income Lab", "newsletter"], ["TubeAnalytics", "demo"]] as const) {
      const t = FORM_TEMPLATES[key]; forms.push({ fields: t.fields, id: (await tx`insert into forms (org_id, business_id, name, template, title, button, thanks, fields, status, source_id, notify_id) values (${org}, ${biz(b)}, ${t.label}, ${key}, ${t.title}, ${t.button}, ${t.thanks}, ${tx.json(t.fields)}, 'active', ${site?.id ?? null}, ${userId}) returning id`)[0].id });
    }
    await tx`insert into landing_pages ${tx([{ org_id: org, business_id: biz("Be Remote Consulting"), form_id: forms[0].id, slug: "demo-ai-consulting", name: "Consulting page", headline: "Find out where AI saves your team time", body: "We look at how your team works and tell you what is worth automating, and what is not.\n\n# What you get\n- A call about your current process\n- A written list of options with rough costs\n- An honest answer if AI is not the right tool", status: "published" },
      { org_id: org, business_id: biz("AI Search Mastery"), form_id: forms[1].id, slug: "demo-ai-visibility", name: "Visibility page", headline: "See how AI search describes your business", body: "", status: "draft" }])}`;
    const links: { code: string; source: string; campaign: string }[] = [];
    for (const [b, name, utm, channel, cost, label, source, video, article] of [["Be Remote Consulting", "Agent tutorial series", "agent-tutorials", "youtube", 0, "Tutorial 1 description", "youtube", "https://www.youtube.com/watch?v=demo-video-1", null], ["Be Remote Consulting", "Process guide", "process-guide", "blog", 12000, "Guide call to action", "blog", null, "https://blog.example/process-guide"], ["AI Search Mastery", "Visibility ads", "visibility-ads", "ads", 45000, "Ad group A", "google", null, null]] as const) {
      const [{ id }] = await tx`insert into campaigns ${tx({ org_id: org, business_id: biz(b), name, utm, channel, status: "active", cost_minor: cost, currency: "USD" })} returning id`;
      links.push({ source, campaign: utm, code: (await tx`insert into campaign_links ${tx({ org_id: org, campaign_id: id, label, destination: "https://demo.example/", source, video_url: video, article_url: article })} returning code`)[0].code });
    }
    await tx`insert into segments (org_id, name, rules) values (${org}, 'New leads', ${tx.json({ stage: "lead", status: "new" })}), (${org}, 'Consulting inquiries', ${tx.json({ form: forms[0].id })})`;
    await tx`insert into knowledge_articles ${tx([["TubeAnalytics", "Connect a YouTube channel", "Getting started", "public", "published", "# Before you start\nYou need to be an owner of the channel.\n\n# Steps\n- Open Settings, then Channels\n- Choose Connect and sign in\n- Wait for the first import, which can take a few minutes"], ["TubeAnalytics", "Refund rules", "Billing", "internal", "published", "Ask the account owner before promising a refund."], ["VisiScan", "Read a visibility report", "Reports", "public", "draft", "Draft text."]].map(([b, title, category, visibility, status, body]) => ({ org_id: org, business_id: biz(b), title, category, visibility, status, body })))}`;
    for (const [i, [subject, status, priority, words, reply]] of ([["Import stopped halfway", "new", "high", "The import stopped at 40 percent.", null], ["How do I add a teammate?", "awaiting", "medium", "I cannot find where to invite someone.", "Open Settings, then Team, and choose Invite."], ["Invoice address is wrong", "in_progress", "medium", "Our address changed in March.", null], ["Chart shows no data", "resolved", "low", "The chart is empty for last week.", "The data arrived this morning. Please reload the page."]] as const).entries()) {
      const c = contacts[i * 5 + 1], [{ id }] = await tx`insert into customer_tickets ${tx({ org_id: org, business_id: biz(i % 2 ? "TubeAnalytics" : "VisiScan"), subject, priority, contact_id: c.id, company_id: c.company, assignee_id: i ? userId : null })} returning id`;
      await tx`insert into ticket_messages (org_id, ticket_id, kind, body) values (${org}, ${id}, 'note', ${`The customer said:\n${words}`})`;
      if (reply) await tx`insert into ticket_messages (org_id, ticket_id, kind, body) values (${org}, ${id}, 'reply', ${reply})`;
      await tx`update customer_tickets set status = ${status} where id = ${id} and status <> ${status}`;
    }
    const [won] = await tx`select id, business_id from deals where org_id = ${org} and project_status is not null limit 1`;
    if (won) await tx`insert into project_updates (org_id, business_id, deal_id, body) values (${org}, ${won.business_id}, ${won.id}, 'The first workflow is ready for your review.')`;
    return { forms, links, emails: (await tx`select primary_email::text as e, full_name as n from contacts where org_id = ${org} order by created_at, id`).map((r) => ({ email: r.e as string, name: r.n as string })) };
  });
  // Submitted through the public path after the records exist, as a visitor would. Two have no known visit.
  for (let i = 0; i < 14; i++) {
    const f = later.forms[i % 2], p = later.emails[i * 7], l = later.links[i % 2 ? 2 : i % 4 ? 1 : 0], at = (d: number) => new Date(Date.now() - d * 864e5).toISOString();
    const a = readAnswers(f.fields, { ...Object.fromEntries(f.fields.filter((x) => x.required).map((x) => [x.key, x.options[0] ?? "We want to save time on reporting."])), ...p, company: "Example Company", website: "company.example" });
    if (!a.ok) throw new Error(`demo form: ${JSON.stringify(a.errors)}`);
    await submitForm(f.id, `demo-form-${i}`, a.data, i > 11 ? [] : [{ at: at(12 + i), source: l.source, campaign: l.campaign, link: l.code, landing: "https://demo.example/" }, ...(i % 3 ? [] : [{ at: at(1), source: "newsletter", landing: "https://demo.example/pricing" }])], null);
  }
  console.log(`Demonstration workspace created. Sign in with ${EMAIL} / ${PASSWORD}`);
}
main().then(() => sql.end()).catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
