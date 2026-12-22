@AGENTS.md

# Automojic CRM: working notes

Commands are in README.md. Current state and next steps are in DEVELOPMENT_STATUS.md; update it and TASKS.md when a feature lands.

## Rules that are easy to break

- All request data access goes through `withUser(userId, tx => ...)` in `src/server/db.ts`. It sets the Postgres role and JWT claims, so RLS applies. Never query tenant tables with the bare `sql` client.
- Mutations are server actions wrapped in `action(schema, permission, fn)`. UI permission checks are cosmetic; RLS is the real check.
- Never edit an applied migration; `scripts/migrate.mjs` refuses. Add a new file. New tenant tables need `org_id` with a cascading FK to `organizations`, composite FKs `(org_id, id)`, RLS policies using `(select app.fn())`, and the audit trigger. `tests/integration/access.test.ts` checks isolation for every table with `org_id`.
- Money is integer minor units plus a currency. Never add amounts in different currencies. Signed value, collected payments, outstanding invoices and recurring revenue are separate measures.
- Import `Link` from `@/components/link`, not `next/link` (prefetching rows floods the database).
- UI is Base UI, not Radix: `render={<X />}`, not `asChild`. A `Button` that renders a link needs `nativeButton={false}`.
- An API call or MCP tool is an entry in `src/server/api/endpoints.ts`. Never add one that sends email, moves money or deletes. After changing a report's `about` text, run `pnpm docs:reports`; a test compares them.
- `src/server/jobs.ts` runs outside Next.js: do not import `next/*` from anything it uses.
- Unbuilt features have no `href` in `src/components/crm/nav.ts` and show as unavailable. Do not add placeholder pages or sample numbers.
- Outbound email needs user approval. Nothing external may be triggered from a demonstration organization (`is_demo`).
