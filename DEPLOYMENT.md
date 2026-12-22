# Deployment

> The Docker files have not been run: the development machine had no Docker daemon. Treat the first `docker compose up` as a test. The backup and restore scripts were tested against the local database.

## Docker Compose

```bash
node deploy/setup.mjs https://crm.example.com https://auth.example.com   # writes .env
# edit .env: SMTP_* (sign-up needs confirmation emails)
docker compose up -d --build
```

Put a TLS reverse proxy in front: the CRM address to port 3000, the Auth address to port 8000. Both ports listen on loopback only. The Auth address is compiled into the browser bundle, so rebuild after changing it.

## Supabase and Vercel

1. Create a Supabase project. Set a password for `crm_app` after running `supabase/bootstrap.sql` in the SQL editor, then run the migrations with `DATABASE_ADMIN_URL` set to the direct connection string.
2. In Supabase Auth, set the site URL and allow `https://your-domain/**` as redirects.
3. Deploy the web app with the variables in `.env.example`, except `DATABASE_ADMIN_URL`.
4. Run the worker (`node dist/worker.cjs`) on any always-on host with `DATABASE_ADMIN_URL`. Imports do not run without it.

This path has not been tested against a hosted project.

## Health

`GET /api/health` returns 503 when the database is unreachable and reports whether the worker is alive.

## Backup, restore, upgrade

```bash
DATABASE_ADMIN_URL=... deploy/backup.sh /secure/path
DATABASE_ADMIN_URL=.../new_empty_database deploy/restore.sh file.dump   # refuses if CRM tables exist
```

Backups contain password hashes and personal data; store them encrypted. To upgrade: back up, pull, rebuild, run migrations, restart web and worker. Migrations only go forward, so roll back by restoring.

## Troubleshooting

| Symptom | Check |
|---|---|
| Import stays queued | Worker is not running; see `/api/health` |
| No confirmation email | `SMTP_*` values and the auth container's logs |
| Confirmation link returns 404 | `GOTRUE_MAILER_URLPATHS_*` must start with `/auth/v1` |
| Migration refuses to run | An applied file was edited; restore it and add a new one |
