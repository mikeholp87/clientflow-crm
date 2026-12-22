# Development status

Updated 23 December 2026.

**Phase:** all 7 built. Not proven in production.

**Database:** migrations 0001 to 0018 applied locally. None pending.

**Last checks:** typecheck and lint clean; 50 unit, 135 integration and 17 browser tests pass; production build succeeds. 78 timed queries on 100,000 contacts all stay under 1 second. New pages viewed in light, dark and mobile widths. Backup, verification and restore ran against the local database.

**Not verified:**
- A real server with a TLS proxy and email, and the upgrade script. The Docker stack, backup and restore run on GitHub Actions.
- Hosted Supabase and Vercel
- Many people using the CRM at the same time
- Claude Code or Codex connected to the MCP server; it was tested with the official client library
- Any real Stripe, Google, Cal.com, VisiScan, DataForSEO, n8n, WordPress or Claude account

GitHub Actions passed for Phase 7 (2ce0137).

**Outstanding errors:** none known in the app.

**Credentials needed:** Stripe test keys, Google OAuth client, Cal.com account, VisiScan key, DataForSEO login, Anthropic key, n8n instance.

**Next steps**
1. Choose a host and install there.
2. Connect real accounts one at a time, starting with test modes.
3. Close the open items in TASKS.md and the known gaps in SECURITY.md before inviting customers.
