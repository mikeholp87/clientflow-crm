# Development status

Updated 22 December 2026.

**Phase:** 1 to 5 complete, 6 next (marketing and service). Phases 6 and 7 are still a large part of the original specification.

**Database:** migrations 0001 to 0014 applied locally. None pending.

**Last checks:** typecheck and lint clean; 43 unit, 92 integration and 12 browser tests pass; production build succeeds. Phase 5 pages viewed in light, dark and mobile widths. The assistant was tested with scripted model answers, so the quality of real answers is unknown.

**Not verified:** Docker Compose, hosted Supabase, Vercel, concurrent load, and any real Stripe, Google, Cal.com, VisiScan, DataForSEO, n8n or Claude account. GitHub Actions passed for Phase 4; Phase 5 has not run there.

**Outstanding errors:** none known in the app.

**Credentials needed:** Stripe test keys, Google OAuth client, Cal.com account, VisiScan key, DataForSEO login, Anthropic key, n8n instance.

**Next steps**
1. Public forms and WordPress.
2. Campaigns, segments and attribution.
3. Tickets, knowledge base and customer portal.
