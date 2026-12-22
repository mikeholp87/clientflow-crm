/** What an API key can be allowed to do. Must match the check on api_keys.scopes. Deleting, sending, members, settings and money movements are left out on purpose. */
export const SCOPES = {
  "contacts.read": "Read contacts, leads and companies", "contacts.write": "Add and change contacts and companies", "deals.read": "Read deals and pipelines", "deals.write": "Add, change and move deals",
  "tasks.read": "Read tasks, meetings and activities", "tasks.write": "Add tasks, notes and activities, and complete tasks", "products.read": "Read products", "invoices.read": "Read invoices and revenue", "sponsorships.read": "Read sponsorships",
  "research.read": "Read website assessments", "reports.read": "Run reports", "marketing.read": "Read marketing results", "email.read": "Read email results in reports", "email.write": "Write email drafts. A person still approves each one", "proposals.read": "Read proposals", "proposals.write": "Write proposal drafts",
  "workflows.read": "Read workflows and their results", "workflows.write": "Start published workflows, which can contact people or other systems", "ai.use": "Use AI for drafts, at your Anthropic cost",
} as const;
export type ApiScope = keyof typeof SCOPES;
export const READ_SCOPES = (Object.keys(SCOPES) as ApiScope[]).filter((s) => s.endsWith(".read"));
