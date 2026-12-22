# Tasks

## Phase 1: done
- [x] Auth, organizations, businesses, roles, invitations, audit log
- [x] Contacts, companies, leads, deals, pipelines, tasks, notes, timeline, My Day
- [x] Search, command palette, saved views, custom fields, tags, bulk actions
- [x] CSV import and export, duplicates, merging
- [x] Dashboard, demonstration data, local services
- [x] Unit, integration, browser and 100k-contact tests

## Phase 1: open
- [x] Run the Docker Compose stack once
- [x] First passing CI run on GitHub
- [ ] `script-src` content security policy
- [ ] Invitations are links to copy; send them by email once Phase 2 has email

## Phase 2: done
- [x] Encrypted token storage, mailboxes, inbox, templates, drafts with approval, scheduled sending
- [x] Follow-ups canceled on reply (scenario 7), meetings, calendar, booking webhooks, My Day

## Phase 2: open
- [ ] Connect a real Google account and a real Cal.com webhook
- [ ] Attachments and HTML email
- [ ] Creating Google Calendar events from the CRM

## Phase 3: done
- [x] Lead research (pasted list, CRM, DataForSEO), website checks, prospects reviewed into the pipeline
- [x] VisiScan adapter, schedules, comparison, branded PDF reports
- [x] Lead scoring with explanations, overrides and history; recommendations; proposal drafts
- [x] Claude drafting with switch, limit and usage records

## Phase 3: open
- [ ] One real run each with VisiScan, DataForSEO and Claude keys
- [ ] Google Places, Apollo, Apify and Treg sources; Ollama
- [ ] PDF font for names outside Western European characters

## Phase 4: done

- [x] Catalog, document sending and acceptance, versions, templates, contracts
- [x] Invoices, payment schedules, payments, refunds, subscriptions, Stripe Checkout and signed webhooks
- [x] Sponsorships with deliverables and reports (scenarios 4 and 5)

## Phase 4: open

- [ ] Try Stripe with a real test-mode account
- [ ] Media kits (need TubeAnalytics)
- [x] Overdue reminders, as a workflow template

## Phase 5: done

- [x] Workflow editor, versions, test mode, durable runs, approvals, retries, log, 7 templates
- [x] Sequences with stop rules, daily mailbox limits, unsubscribe links, do-not-email list
- [x] Incoming and outgoing webhooks, n8n, scheduled jobs page
- [x] Assistant with confirmed actions, AI usage
- [x] Scenario 3, started by an incoming webhook

## Phase 5: open

- [ ] One real conversation with a Claude key, and one real n8n call

## Phase 6: done

- [x] Form builder, embed script, WordPress plugin, landing pages
- [x] Campaigns, tracked links, attribution, segments, lead sources
- [x] Tickets, email to ticket, knowledge base, customer portal, shared files
- [x] Customer portal isolation tests

## Phase 6: open

- [ ] Install the WordPress plugin on a live site with a real consent plugin
- [ ] Captcha or confirmed opt-in for public forms
- [ ] Attachments on emailed ticket replies and on tickets that arrive by email
- [ ] One real ticket reply draft with a Claude key

## Phase 7: done

- [x] Reports, custom report builder, saved and scheduled reports, CSV and PDF
- [x] REST API, OpenAPI, scoped keys, rate limit, signed events, MCP server
- [x] Permission exceptions, integration overview and tests, export, history limits, deletion
- [x] Report timings with 100,000 contacts
- [x] Install, upgrade, backup, verify and restore scripts; deployment guide

## Phase 7: open

- [x] First passing `compose` job on GitHub Actions
- [ ] Install on a real server with TLS and email, then run the upgrade script once
- [ ] Connect a real Claude Code and a real Codex to the MCP server
- [ ] One trial on hosted Supabase and Vercel
- [ ] Competitor research
- [ ] Key rotation for `ENCRYPTION_KEY`
