# Development status

Updated 23 December 2026.

**Phase:** all 7 built. Not proven in production.

**Database:** migrations 0001 to 0018 applied locally. None pending.

**Last checks:** typecheck and lint clean; 50 unit, 135 integration and 17 browser tests pass; production build succeeds. 78 timed queries on 100,000 contacts all stay under 1 second. New pages viewed in light, dark and mobile widths. Backup, verification and restore ran against the local database.

**Not verified:**
- Docker Compose, the install and upgrade scripts, and the backup scripts inside Docker. The `compose` job on GitHub Actions covers all but the upgrade script and has not run yet.
- Hosted Supabase and Vercel
- Many people using the CRM at the same time
- Claude Code or Codex connected to the MCP server; it was tested with the official client library
- Any real Stripe, Google, Cal.com, VisiScan, DataForSEO, n8n, WordPress or Claude account

GitHub Actions passed for Phase 6 (99e600f).

**Outstanding errors:** none known in the app.

**Credentials needed:** Stripe test keys, Google OAuth client, Cal.com account, VisiScan key, DataForSEO login, Anthropic key, n8n instance.

**Next steps**
1. Get the `compose` job to pass, then install on a test server.
2. Connect real accounts one at a time, starting with test modes.
3. Close the open items in TASKS.md and the known gaps in SECURITY.md before inviting customers.
