import {
  Activity, BarChart3, Bell, BookOpen, Bot, Briefcase, Building2, Calendar, CalendarClock, CreditCard, FileCheck, FileSignature, FileText, Filter, FormInput, Gauge,
  Globe, Handshake, Inbox, KanbanSquare, KeyRound, LayoutDashboard, LifeBuoy, LineChart, ListChecks, Mail, Megaphone, MessagesSquare, Package, Plug, Radar, Receipt, Repeat, ScrollText,
  Search, Settings, ShieldCheck, Sparkles, Star, Store, Sun, Swords, Target, UserPlus, Users, Webhook, Workflow, type LucideIcon,
} from "lucide-react";

/** Items without an href are planned but not built yet; the sidebar shows them as unavailable. */
export type NavItem = { label: string; icon: LucideIcon; href?: string; permission?: string };
export const NAV: { group: string; items: NavItem[] }[] = [
  { group: "Workspace", items: [
    { label: "Dashboard", icon: LayoutDashboard, href: "/dashboard" }, { label: "My Day", icon: Sun, href: "/my-day" },
    { label: "AI Assistant", icon: Bot, href: "/assistant", permission: "ai.use" }, { label: "Notifications", icon: Bell, href: "/notifications" }] },
  { group: "CRM", items: [
    { label: "Contacts", icon: Users, href: "/contacts", permission: "contacts.read" }, { label: "Companies", icon: Building2, href: "/companies", permission: "contacts.read" },
    { label: "Leads", icon: Target, href: "/leads", permission: "contacts.read" }, { label: "Deals", icon: Briefcase, href: "/deals", permission: "deals.read" },
    { label: "Pipelines", icon: KanbanSquare, href: "/pipelines", permission: "deals.read" }, { label: "Activities", icon: Activity, href: "/activities", permission: "tasks.read" },
    { label: "Tasks", icon: ListChecks, href: "/tasks", permission: "tasks.read" }] },
  { group: "Communications", items: [
    { label: "Unified Inbox", icon: Inbox, href: "/inbox", permission: "email.read" }, { label: "Email Templates", icon: Mail, href: "/templates", permission: "email.read" }, { label: "Sequences", icon: Repeat, href: "/sequences", permission: "workflows.read" }, { label: "Meetings", icon: CalendarClock, href: "/meetings", permission: "tasks.read" }, { label: "Calendar", icon: Calendar, href: "/calendar", permission: "tasks.read" }] },
  { group: "Marketing", items: [
    { label: "Campaigns", icon: Megaphone, href: "/campaigns", permission: "marketing.read" }, { label: "Forms", icon: FormInput, href: "/forms", permission: "marketing.read" }, { label: "Landing Pages", icon: Globe, href: "/landing-pages", permission: "marketing.read" }, { label: "Lead Sources", icon: Filter, href: "/lead-sources", permission: "contacts.read" }, { label: "Audience Segments", icon: UserPlus, href: "/segments", permission: "marketing.read" }] },
  { group: "Sales", items: [
    { label: "Products", icon: Package, href: "/products", permission: "products.read" }, { label: "Proposals", icon: FileText, href: "/proposals", permission: "proposals.read" }, { label: "Contracts", icon: FileSignature, href: "/contracts", permission: "proposals.read" }, { label: "Quotes", icon: FileCheck, href: "/quotes", permission: "proposals.read" },
    { label: "Invoices", icon: Receipt, href: "/invoices", permission: "invoices.read" }, { label: "Payments", icon: CreditCard, href: "/payments", permission: "invoices.read" }, { label: "Subscriptions", icon: Repeat, href: "/subscriptions", permission: "invoices.read" }, { label: "Sponsorships", icon: Handshake, href: "/sponsorships", permission: "sponsorships.read" }] },
  { group: "Intelligence", items: [
    { label: "Lead Discovery", icon: Radar, href: "/research", permission: "research.read" }, { label: "Website Audits", icon: Gauge, href: "/audits", permission: "research.read" }, { label: "Lead Scoring", icon: Star, href: "/scoring", permission: "contacts.read" }, { label: "Recommendations", icon: Sparkles, href: "/recommendations", permission: "research.read" }, { label: "Competitor Research", icon: Swords }] },
  { group: "Automation", items: [
    { label: "Workflows", icon: Workflow, href: "/workflows", permission: "workflows.read" }, { label: "AI Agents", icon: Bot, href: "/ai-agents", permission: "api.manage" }, { label: "Scheduled Jobs", icon: CalendarClock, href: "/jobs", permission: "workflows.read" }, { label: "Webhooks", icon: Webhook, href: "/webhooks", permission: "workflows.read" }, { label: "Execution Logs", icon: ScrollText, href: "/runs", permission: "workflows.read" }] },
  { group: "Customer Service", items: [
    { label: "Support Tickets", icon: LifeBuoy, href: "/tickets", permission: "tickets.read" }, { label: "Knowledge Base", icon: BookOpen, href: "/knowledge", permission: "knowledge.read" }, { label: "Customer Portal", icon: MessagesSquare, href: "/portal-access", permission: "portal.manage" }] },
  { group: "Reporting", items: [
    { label: "Sales Analytics", icon: BarChart3, href: "/reports/sales", permission: "reports.read" }, { label: "Revenue Analytics", icon: LineChart, href: "/reports/revenue", permission: "reports.read" }, { label: "Marketing Analytics", icon: Search, href: "/attribution", permission: "marketing.read" }, { label: "Activity Reports", icon: Activity, href: "/reports/activity", permission: "reports.read" }, { label: "Custom Reports", icon: FileText, href: "/reports", permission: "reports.read" }] },
  { group: "Administration", items: [
    { label: "Businesses", icon: Store, href: "/businesses" }, { label: "Team Members", icon: Users, href: "/team" }, { label: "Integrations", icon: Plug, href: "/integrations", permission: "email.read" }, { label: "API Keys", icon: KeyRound, href: "/api-keys", permission: "api.manage" },
    { label: "Settings", icon: Settings, href: "/settings" }, { label: "Audit Logs", icon: ShieldCheck, href: "/audit-logs", permission: "audit.read" }] },
];
