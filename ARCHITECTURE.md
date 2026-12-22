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
- **Search.** Trigram indexes behind security-definer functions that return only ids the caller may see.
- **Scope.** The current organization and business are cookies, validated against membership on every request.

## Decisions

| Decision | Reason |
|---|---|
| Direct Postgres instead of the Supabase REST client | Transactions across several writes, and one query language for app and worker |
| Postgres as the job queue | No extra service to host; jobs commit with the data that caused them |
| Lifecycle stage on the contact, consent per business | One person has one stage, but may opt out of one business only |
| No link prefetching | Every page is per-user and reads the database |
