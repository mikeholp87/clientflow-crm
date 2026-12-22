# Architecture

```
Browser ── Next.js (App Router, server actions) ── Postgres (RLS)
              │                                      ▲
              └── Supabase Auth (sessions, MFA)      │ queue: background_jobs
                                         Worker ─────┘
```

- **Web app.** Pages are server components that read through `withUser`. Mutations are server actions returning `{ ok, data } | { ok: false, error, fields }`. `src/proxy.ts` refreshes the session and redirects signed-out visitors; it is a convenience, not the security boundary.
- **Database access.** The app logs in as `crm_app`, which owns nothing. Each transaction switches to `authenticated` with the user's claims, so Postgres enforces tenancy even if application code is wrong. Multi-step operations are atomic because they share that transaction.
- **Worker.** `src/worker.ts` polls `background_jobs` with `for update skip locked`, leases, retries with backoff, and dedupe keys. Its admin connection is used only for the queue; handlers run as the user who queued the job.
- **Workflows.** Publishing freezes a draft as a numbered version, and a run keeps the version it began with. The worker carries out one step per transaction and records it, so a restart continues at the next step. Waits are jobs with a later due time; no browser needs to be open. Database triggers start runs in the same transaction as the change that caused them.
- **Assistant.** A tool loop over the Messages API, run by this server. Each tool is a narrow function with a checked input that reads as the signed-in user, so RLS applies. Tools that would change something only store a proposal; it runs once, as that user, after they confirm.
- **API and MCP.** `src/server/api/endpoints.ts` is one list of calls. The REST routes, the OpenAPI file, the reference page and the MCP tools are all made from it. A call runs in `withUser` with the key, which sets `app.key`; `app.has_permission` reads it, so Postgres applies the scopes.
- **Reports.** `src/server/reports.ts` holds every ready-made report with its formula text. Pages, exports and scheduled runs use the same function, as the person who asks.
- **Public pages.** Forms, landing pages and help sites run as the `anon` role, which can call only a few functions. `public/embed.js` places a form in an iframe on other sites and passes visit details by `postMessage`.
- **Customer portal.** `/portal` uses the same sign-in but its own actions and routes. It never loads a staff context.
- **Search.** Trigram indexes behind security-definer functions that return only ids the caller may see.
- **Scope.** The current organization and business are cookies, validated against membership on every request.

## Decisions

| Decision | Reason |
|---|---|
| Direct Postgres instead of the Supabase REST client | Transactions across several writes, and one query language for app and worker |
| Postgres as the job queue | No extra service to host; jobs commit with the data that caused them |
| Lifecycle stage on the contact, consent per business | One person has one stage, but may opt out of one business only |
| Messages API with our own loop instead of Managed Agents | The CRM is self-hosted, and tools must run under the user's row-level security |
| No link prefetching | Every page is per-user and reads the database |
