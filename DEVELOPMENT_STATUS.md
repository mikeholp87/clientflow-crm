# Development status

Updated 22 December 2026.

**Phase:** 1 to 3 complete, 4 next. Phases 4 to 7 are still most of the original specification.

**Database:** migrations 0001 to 0012 applied locally. None pending.

**Last checks:** typecheck and lint clean; 32 unit, 54 integration and 7 browser tests pass; production build succeeds.

**Not verified:** Docker Compose, GitHub Actions, hosted Supabase, Vercel, concurrent load, and any real Google, Cal.com, VisiScan, DataForSEO or Claude account.

**Outstanding errors:** none known.

**Credentials needed:** Google OAuth client, Cal.com account, VisiScan key, DataForSEO login, Anthropic key; Stripe test keys for phase 4.

**Next steps**
1. Migration 0013: products, proposal sending and versions, contracts, invoices, payments, subscriptions, sponsorships.
2. Stripe Checkout and signed webhooks with duplicate protection (scenario 5).
3. Sponsorship module (scenario 4).

## Phase 4 in progress (2026-12-22)

Built: products, quotes, proposals, contracts, customer links with acceptance, invoices, payments, refunds, subscriptions, Stripe (Checkout, signed webhook), sponsorships, invoice PDFs, dashboard money figures, and demonstration data (the extended seed runs). Migration 0013 is applied to the local database.

Checked: type check, lint, 37 unit tests and 73 integration tests pass. Stripe is tested only with signed simulated events and a fake client; no real Stripe call was made.

Left before Phase 4 is complete:
- Browser scenarios 4 (sponsorship to agreement, deliverables, invoice) and 5 (same payment webhook twice) pass on their own. The whole browser suite has not been completed since Phase 4 was added.
- Look at the new pages in light, dark and mobile widths.
- Update README, INTEGRATIONS, SECURITY, DATABASE, ROADMAP, CHANGELOG and TASKS for Phase 4.

Then Phases 5 to 7.

