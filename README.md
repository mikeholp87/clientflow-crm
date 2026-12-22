# Automojic CRM

A multi-tenant CRM for running several businesses from one workspace. Next.js, TypeScript and PostgreSQL with row-level security.

**Status:** all 7 phases are built and tested locally. It has not run in production. Gmail, Google Calendar, Cal.com, VisiScan, DataForSEO, Stripe, n8n and Claude have only been tested against simulated services. The Docker stack is installed, backed up and restored on GitHub Actions only, and the hosted Supabase and Vercel path has never been run. Parts that are not built are marked in the app. See [TASKS.md](TASKS.md).

## What works today

- Sign-up with email confirmation, password reset, two-factor authentication, invitations by link
- Organizations, multiple businesses, eight roles with editable permissions, per-business access
- Contacts, companies, leads, deals, configurable pipelines (board, table, forecast), tasks, notes, activity timeline, My Day
- Custom fields, tags, saved views, bulk actions, global search (Ctrl/Cmd+K), audit log
- Email drafts that need approval, scheduled follow-ups that stop when the contact replies, templates, unified inbox, meetings, calendar
- Lead research from a pasted list, existing companies or DataForSEO, with website checks, evidence and a reviewed step into the pipeline
- Website audits with history, repeat schedules and branded PDF reports; optional VisiScan scans
- Explainable lead scores with editable weights and recorded overrides; recommendations that become tasks
- Products, quotes, proposals and contracts with versions, customer links and online acceptance
- Invoices, payment schedules, refunds and subscriptions; customers can pay through Stripe (tested with simulated events only)
- Sponsorships with deliverables, contract, invoice and reports
- Proposal drafts with PDF export; optional Claude drafting for emails, recommendations and proposals (off by default)
- Workflow editor with versions, a test mode, approvals and an execution log; 7 workflow templates
- Email sequences that wait for approval and stop on a reply, booking, bounce or unsubscribe
- Signed outgoing webhooks and n8n calls to approved addresses; incoming webhooks that start a workflow
- AI assistant that answers from your records and prepares changes for you to confirm (off by default; tested with a simulated model only)
- Form builder with an embed script and a WordPress plugin, landing pages, campaigns with tracked links, audience segments
- Attribution by first or most recent known visit, which shows how many people have no known visit
- Support tickets from staff, email or the portal, with internal notes, files and response times; knowledge base with public help sites
- Customer portal for tickets, documents, invoices, shared files, project updates and meetings
- CSV import with column matching, preview, duplicate handling, error download and rollback; CSV export
- Duplicate suggestions and reviewed merging
- Ready-made and custom reports with links to the records behind them, CSV and PDF export, and scheduled runs; [every formula is documented](REPORTS.md)
- REST API with scoped keys and an OpenAPI file, signed events, and an MCP server for Claude Code, Codex and other agents (read-only unless you allow more)
- Integrations page with the real state, account, access, last success and last error of every service, and connection tests
- Permission exceptions per person, full export, history limits, workspace and account deletion
- Dashboard with date ranges and widgets you can reorder or hide

## Run it locally

Needs Node 24 or later, pnpm, PostgreSQL 17 binaries (`initdb`, `pg_ctl`, `psql`) and Linux x64. No paid services or Docker.

```bash
pnpm install
pnpm setup:env     # writes .env.local with fresh local secrets
pnpm services      # Postgres, Supabase Auth and a mail catcher, all on loopback; data in .local/
pnpm db:migrate
pnpm db:seed       # optional demonstration workspace; prints the sign-in
pnpm dev           # http://localhost:3000
pnpm worker        # second terminal: imports, email, workflows and other background jobs
```

Confirmation and reset emails are caught at http://127.0.0.1:54333. Nothing is sent to real addresses.

`pnpm db:reset --yes` empties the local database. It refuses to run unless `APP_ENV=development` and the host is loopback.

## Checks

| Command | What it does |
|---|---|
| `pnpm typecheck`, `pnpm lint` | Static checks |
| `pnpm test:unit` | Formatting, parsing, forms |
| `pnpm test:integration` | Real Postgres: tenant isolation, permissions, merging, deals, imports, jobs, workflows, assistant, API, MCP, reports |
| `pnpm build && pnpm test:e2e` | Browser scenarios against the production build and worker |
| `pnpm test:perf` | List, search, dashboard and report timings with 100,000 contacts |

## More

[ARCHITECTURE](ARCHITECTURE.md) · [DATABASE](DATABASE.md) · [REPORTS](REPORTS.md) · [SECURITY](SECURITY.md) · [INTEGRATIONS](INTEGRATIONS.md) · [DEPLOYMENT](DEPLOYMENT.md) · [ROADMAP](ROADMAP.md) · [CHANGELOG](CHANGELOG.md)
