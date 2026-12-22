# Database

Migrations are in `supabase/migrations`, applied in order by `pnpm db:migrate`, recorded with checksums. `supabase/bootstrap.sql` creates the roles that managed Supabase already has.

## Tables

- **Tenancy:** `organizations`, `profiles`, `businesses`, `memberships`, `business_memberships`, `invitations`, `permissions`, `role_permissions`
- **CRM:** `contacts` (with `contact_emails`, `contact_phones`, `contact_business_relationships`), `companies` (with `company_businesses`, `company_contacts`), `pipelines`, `pipeline_stages`, `deals`, `deal_contacts`, `deal_stage_history`, `tasks`, `notes`, `activities`
- **Organization of records:** `tags`, `entity_tags`, `custom_fields`, `saved_views`, `user_preferences`, `lead_sources`, `external_record_mappings`, `contact_merges`
- **Communications:** `mailboxes`, `mailbox_secrets`, `email_templates`, `email_threads`, `email_messages`, `meetings`, `webhook_endpoints`, `webhook_secrets`, `webhook_events`
- **Revenue generation:** `integrations`, `integration_secrets`, `ai_settings`, `ai_usage`, `scoring_models`, `lead_scores`, `research_campaigns`, `prospects`, `assessments`, `assessment_schedules`, `recommendations`, `proposals`
- **Operations:** `imports`, `import_rows`, `background_jobs`, `notifications`, `audit_logs`, `rate_limits`

- **Sales and payments:** `products`, `proposals` (also quotes and contracts), `document_versions`, `document_templates`, `billing_profiles`, `invoices`, `invoice_items`, `payments`, `subscriptions`, `stripe_accounts`, `stripe_secrets`, `stripe_events`, `sponsorships`, `sponsorship_deliverables`
- **Automation and AI:** `workflows` (also sequences), `workflow_versions`, `workflow_runs`, `workflow_steps`, `workflow_hooks`, `webhook_targets`, `webhook_target_secrets`, `suppressions`, `ai_conversations`, `ai_messages`, `ai_actions`
- **Marketing:** `campaigns`, `campaign_links`, `forms`, `form_submissions`, `landing_pages`, `landing_page_views`, `attribution_events`, `segments`
- **Service:** `customer_tickets`, `ticket_messages`, `knowledge_articles`, `files`, `project_updates`, `portal_access`

- **Platform:** `api_keys`, `member_permissions`, `saved_reports`, `report_runs`, `webhook_deliveries`

Files are stored in the database, up to 4 MB each, so a database backup contains them. Move them to object storage if they grow large.

Attribution gives each person one visit: the earliest known, or the latest known before their first payment. People without a known visit stay in the report as their own row.

Money figures: *collected* is payments less refunds in the period; *outstanding* is the unpaid part of issued invoices; *recurring* is active subscriptions as a monthly amount before tax; *churn* is subscriptions canceled in the period out of those running when it began. "Paid", "partly paid" and "overdue" are worked out from amounts and dates, not stored.

All report formulas are in [REPORTS.md](REPORTS.md).

## Conventions

- Composite foreign keys `(org_id, id)` make cross-organization links impossible, even for an administrator connection.
- An email address belongs to one contact per organization, ignoring case.
- Deal status follows its stage. Stage history and audit logs cannot be changed by the app.
- Records are archived, not deleted, except when an owner deletes the workspace. `organizations.retention_months` limits history only. Deleting an organization cascades through everything it owns.
- Times are UTC. Money is integer minor units with a currency code.

## Performance

`pnpm test:perf` generates 100,000 contacts and 10,000 deals and times the real query code, as an owner and as a member limited to one business. On the development machine (8 cores, 22 December 2026) the slowest single run was 301 ms, a broad name search by a restricted member. The slowest report, attribution over a year, took 469 ms in the slower of two runs (23 December 2026). These are database timings for one user at a time, not page loads or concurrent load.
