# Automojic CRM

A multi-tenant CRM for running several businesses from one workspace. Next.js, TypeScript and PostgreSQL with row-level security.

**Status:** Phases 1 to 3 of 7 (CRM foundation, communications, revenue generation) are built and tested. Gmail, Google Calendar, Cal.com, VisiScan, DataForSEO and Claude have only been tested against simulated services. Payments, automation, the AI assistant, marketing, support and the public API are not built. The sidebar marks them "Not built". See [TASKS.md](TASKS.md).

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
- CSV import with column matching, preview, duplicate handling, error download and rollback; CSV export
- Duplicate suggestions and reviewed merging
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
pnpm worker        # second terminal: imports and other background jobs
```

Confirmation and reset emails are caught at http://127.0.0.1:54333. Nothing is sent to real addresses.

`pnpm db:reset --yes` empties the local database. It refuses to run unless `APP_ENV=development` and the host is loopback.

## Checks

| Command | What it does |
|---|---|
| `pnpm typecheck`, `pnpm lint` | Static checks |
| `pnpm test:unit` | Formatting, parsing, forms |
| `pnpm test:integration` | Real Postgres: tenant isolation, permissions, merging, deals, imports, jobs |
| `pnpm build && pnpm test:e2e` | Browser scenarios against the production build and worker |
| `pnpm test:perf` | List, search and dashboard timings with 100,000 contacts |

## More

[ARCHITECTURE](ARCHITECTURE.md) · [DATABASE](DATABASE.md) · [SECURITY](SECURITY.md) · [INTEGRATIONS](INTEGRATIONS.md) · [DEPLOYMENT](DEPLOYMENT.md) · [ROADMAP](ROADMAP.md) · [CHANGELOG](CHANGELOG.md)
