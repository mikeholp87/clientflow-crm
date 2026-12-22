export const LIFECYCLE = {
  subscriber: "Subscriber", lead: "Lead", mql: "Marketing qualified lead", sql: "Sales qualified lead", opportunity: "Opportunity",
  customer: "Customer", repeat_customer: "Repeat customer", former_customer: "Former customer", partner: "Partner", other: "Other",
} as const;
export const TEMPLATE_CATEGORIES = ["Consulting introduction", "Website assessment follow-up", "AI automation proposal", "Meeting confirmation", "Post-meeting follow-up", "Proposal reminder", "Sponsorship rate response", "Sponsorship negotiation", "Invoice reminder", "Client onboarding", "Customer reactivation", "Partnership proposal"];
export const LEAD_STATUS = {
  new: "New", working: "Working", qualified: "Qualified", nurture: "Nurture", unqualified: "Unqualified", none: "Not a lead",
} as const;
export const RELATIONSHIP = {
  prospect: "Prospect", customer: "Customer", subscriber: "Subscriber", member: "Member", former_customer: "Former customer",
  partner: "Partner", sponsor: "Sponsor", affiliate: "Affiliate", other: "Other",
} as const;
export const CONSENT = { unknown: "Unknown", opted_in: "Opted in", opted_out: "Opted out" } as const;
export const PRIORITY = { high: "High", medium: "Medium", low: "Low" } as const;
export const INTERVAL = { month: "Monthly", quarter: "Quarterly", year: "Yearly" } as const;
export const PROJECT_STATUS = { not_started: "Not started", in_progress: "In progress", testing: "Testing", delivered: "Delivered" } as const;
export const ACTIVITY = { call: "Call", email: "Email", meeting: "Meeting", message: "Message", other: "Other" } as const;
export const STAGE_FIELDS = {
  value: "Value", company: "Company", contact: "Primary contact", expected_close_on: "Expected close date", next_action: "Next action", owner: "Owner",
} as const;
export const ROLES = {
  owner: "Organization Owner", admin: "Administrator", sales_manager: "Sales Manager", sales_rep: "Sales Representative",
  marketing_manager: "Marketing Manager", support: "Customer Support", accountant: "Accountant", read_only: "Read Only",
} as const;
export const LOST_REASONS = ["Price", "Timing", "No response", "Chose a competitor", "Not a fit", "Budget cut"];
export const EMPLOYEE_RANGES = ["1-10", "11-50", "51-200", "201-500", "501-1000", "1000+"];
export const REVENUE_RANGES = ["Under $1M", "$1M-$10M", "$10M-$50M", "$50M-$250M", "$250M+"];
export const CURRENCIES = ["USD", "EUR", "GBP", "THB", "CAD", "AUD", "SGD", "JPY"];
export const TIMEZONES = [
  "UTC", "America/New_York", "America/Chicago", "America/Denver", "America/Los_Angeles", "Asia/Bangkok", "Asia/Singapore",
  "Europe/London", "Europe/Berlin", "Australia/Sydney",
];
export const DEFAULT_SOURCES = ["Website form", "YouTube", "Referral", "Outbound", "LinkedIn", "Paid ads", "Import", "Other"];

type Kind = "open" | "won" | "lost";
const s = (name: string, probability: number, kind: Kind = "open") => ({ name, probability, kind });
/** Probabilities are starting assumptions, editable per stage. */
export const DEFAULT_PIPELINES = [
  { name: "AI Consulting", stages: [s("New Lead", 5), s("Research Required", 10), s("Qualified", 20), s("Contacted", 25), s("Discovery Call Booked", 35),
    s("Discovery Call Completed", 45), s("Proposal Sent", 60), s("Negotiation", 75), s("Contract Signed", 90), s("Closed Won", 100, "won"), s("Closed Lost", 0, "lost")] },
  { name: "Automation Projects", stages: [s("Inquiry", 10), s("Requirements Gathering", 25), s("Technical Assessment", 40), s("Estimate Sent", 55),
    s("Awaiting Approval", 70), s("Deposit Received", 95), s("Closed Won", 100, "won"), s("Closed Lost", 0, "lost")] },
  { name: "YouTube Sponsorships", stages: [s("New Inquiry", 10), s("Brand Research", 20), s("Rate Sent", 35), s("Negotiating", 55), s("Contract Received", 75),
    s("Agreement Signed", 90), s("Closed Won", 100, "won"), s("Closed Lost", 0, "lost")] },
  { name: "SaaS Sales", stages: [s("Prospect", 5), s("Trial Started", 20), s("Product Activated", 35), s("Demo Scheduled", 50), s("Sales Qualified", 65),
    s("Paid Subscription", 100, "won"), s("Closed Lost", 0, "lost")] },
  { name: "Coaching", stages: [s("Inquiry", 10), s("Application Received", 20), s("Qualified", 35), s("Consultation Booked", 50), s("Offer Presented", 65),
    s("Payment Received", 95), s("Closed Won", 100, "won"), s("Closed Lost", 0, "lost")] },
  { name: "Agency Partnerships", stages: [s("Identified", 5), s("Contacted", 15), s("Interested", 35), s("Meeting Scheduled", 50), s("Agreement Proposed", 70),
    s("Active Partner", 100, "won"), s("Closed Lost", 0, "lost")] },
];
export const INITIAL_BUSINESSES = [
  { name: "Automojic", website: "", color: "#2563EB", description: "AI automation agency" },
  { name: "Be Remote Consulting", website: "https://www.beremoteconsulting.com", color: "#4F46E5", description: "AI consulting, coaching and implementation" },
  { name: "TubeAnalytics", website: "https://www.tubeanalytics.net", color: "#DC2626", description: "YouTube analytics SaaS" },
  { name: "VisiScan", website: "https://www.visiscan.app", color: "#0891B2", description: "AI search visibility SaaS" },
  { name: "AI Automation Station", website: "", color: "#D97706", description: "YouTube channel" },
  { name: "AI Income Lab", website: "", color: "#16A34A", description: "Paid educational community" },
  { name: "AI Search Mastery", website: "", color: "#9333EA", description: "AI search education community" },
];
