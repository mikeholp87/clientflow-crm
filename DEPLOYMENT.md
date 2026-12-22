# Deployment

> **Not yet proven:** the Docker stack has never been started, because the development machine has no Docker daemon. A GitHub Actions job (`compose`) builds it, starts it, checks its health, backs it up and restores it; wait for that job to pass before relying on it. The Supabase and Vercel path has not been tried. Backup, verification and restore were tested against a local PostgreSQL 17.

| Option | Use it when |
|---|---|
| [Debian, Ubuntu Server or a VPS](#debian-ubuntu-server-or-a-vps) | You want one server that runs everything |
| [Docker Compose by hand](#docker-compose-by-hand) | You already run Docker |
| [Vercel with Supabase](#vercel-with-supabase) | You prefer managed hosting; the worker still needs a server |
| [Without Docker](#without-docker) | Local use or development |

None of them needs a paid API. Integrations are optional.

## Debian, Ubuntu Server or a VPS

Allow at least 2 GB of memory for the build; this is an estimate, not a measurement. You need two DNS names that point to the server, such as `crm.example.com` and `auth.example.com`, and an SMTP account for confirmation emails.

1. Install Docker Engine with the Compose plugin from Docker's own packages: [Debian](https://docs.docker.com/engine/install/debian/) 12 or 13, or [Ubuntu](https://docs.docker.com/engine/install/ubuntu/) 22.04 or later. Your user must be allowed to run Docker; see [the steps after installation](https://docs.docker.com/engine/install/linux-postinstall/). Members of the `docker` group have root access to the server.
2. Fetch the code and start the installer:

   ```bash
   sudo mkdir -p /opt/automojic-crm && sudo chown "$USER" /opt/automojic-crm
   git clone https://github.com/mikeholp87/clientflow-crm.git /opt/automojic-crm
   cd /opt/automojic-crm
   deploy/install.sh https://crm.example.com https://auth.example.com
   ```

3. It writes `.env` with fresh secrets and stops. Fill in the `SMTP_` values, then run `deploy/install.sh` again. It builds, migrates, starts everything and waits until the web app, database and worker are healthy.
4. Put a TLS proxy in front. For [Caddy](https://caddyserver.com/docs/), start from `deploy/Caddyfile.example`. The CRM listens on port 3000 and Auth on port 8000, both on loopback only. Open only ports 80, 443 and SSH in the firewall.
5. Copy `.env` to a safe place outside the server. Without `ENCRYPTION_KEY`, a restored backup cannot open its integration keys.

The first person to sign up can create a workspace, and so can everyone after them. Limit access at the proxy if the CRM is only for you.

## Docker Compose by hand

```bash
node deploy/setup.mjs https://crm.example.com https://auth.example.com   # writes .env
docker compose up -d --build
docker compose ps
```

Services: `db`, `auth`, `gateway`, `migrate` (runs once), `web`, `worker`. The Auth address is compiled into the browser bundle, so rebuild after changing it.

## Vercel with Supabase

1. Create a Supabase project. In its SQL editor run `supabase/bootstrap.sql`, then `alter role crm_app password '...'` with a long random password.
2. Run the migrations from your computer: `DATABASE_ADMIN_URL=... node scripts/migrate.mjs`.
3. In Supabase Auth, set the site URL and allow `https://your-domain/**` as redirects.
4. Import the repository in Vercel and set the variables below.
5. Run the worker on an always-on host: `pnpm install && pnpm build:worker && node dist/worker.cjs`. Email, imports, workflows, scheduled reports and webhooks wait until it runs.

Connection strings, following [Supabase's rules](https://supabase.com/docs/guides/database/connecting-to-postgres):

| Where | Connection |
|---|---|
| Vercel, `DATABASE_URL` | Shared pooler, transaction mode, port 6543, user `crm_app.PROJECT-REF`. The app turns prepared statements off on this port |
| Worker and migrations | Direct connection, or the shared pooler in session mode on port 5432 if the host has only IPv4 |

Never set `DATABASE_ADMIN_URL` on Vercel. Vercel limits request and response bodies to 4.5 MB, so a full export of a large workspace may fail there; use `deploy/backup.sh` instead.

## Without Docker

Follow "Run it locally" in the [README](README.md). `pnpm build && pnpm start` runs the production build, and `pnpm build:worker && node --env-file=.env.local dist/worker.cjs` the worker.

## Settings

| Variable | Web | Worker | Notes |
|---|---|---|---|
| `APP_ENV` | yes | yes | `production` |
| `APP_URL` | yes | yes | Public address, without a slash at the end |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | at build and run | yes | Public by design |
| `DATABASE_URL` | yes | yes | Signs in as `crm_app` |
| `DATABASE_ADMIN_URL` | **never** | yes | Queue and migrations |
| `ENCRYPTION_KEY` | yes | yes | 32 bytes, base64, the same on both |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | optional | optional | Gmail and Google Calendar |
| `ALLOW_PRIVATE_WEBHOOKS` | optional | optional | Read [SECURITY.md](SECURITY.md) first |

`deploy/setup.mjs` writes all of these for Docker.

## Worker

One worker is enough to start with. More can run side by side, because each job is claimed by one of them. After a crash, a job is picked up again when its lease ends. The **Scheduled Jobs** page lists failed jobs and can retry them.

## Health

`GET /api/health` answers 503 when the database cannot be reached, and says whether the worker is running. Point an uptime monitor at it and look for `"worker":"ok"`. `docker compose ps` shows the same for each container.

## Backup

```bash
deploy/backup.sh /var/backups/automojic                          # Docker
DATABASE_ADMIN_URL=postgres://... deploy/backup.sh /secure/path  # any other Postgres 17
deploy/verify-backup.sh /var/backups/automojic/crm-....dump
```

`verify-backup.sh` restores the file into a temporary database on the same server, counts what is in it and removes that database again. For nightly backups that are kept 30 days, edit and install the two files in `deploy/systemd`.

Backups hold everything: accounts with password hashes, uploaded files and personal data. Store them encrypted, copy them to another machine, and keep `.env` separately.

On hosted Supabase, use its own backups. These scripts have not been tried there.

## Restore

Restoring never overwrites: the script stops if the database already has CRM tables.

On a new server with Docker, put the old `.env` in place, then:

```bash
docker compose up -d --wait db
deploy/restore.sh crm-....dump
deploy/install.sh
```

Without Docker, create an empty database, run `supabase/bootstrap.sql` on a new cluster, and run `DATABASE_ADMIN_URL=.../new_database deploy/restore.sh crm-....dump`.

## Upgrade

`deploy/upgrade.sh` makes a backup, proves it, fetches the new version, builds, migrates, restarts and checks health. The site is briefly unavailable.

Migrations only go forward. To go back, check out the version the script printed and restore its backup into a new volume. Keep the old volume until the restored copy works: set another project name with `COMPOSE_PROJECT_NAME`, stop the old stack with `docker compose stop`, and follow the restore steps.

## Troubleshooting

| Symptom | Check |
|---|---|
| Imports, email or workflows stay queued | The worker is not running: `/api/health`, then `docker compose logs worker` |
| No confirmation email | `SMTP_` values, then `docker compose logs auth` |
| Confirmation link returns 404 | `GOTRUE_MAILER_URLPATHS_*` must start with `/auth/v1` |
| Sign-in fails after changing the Auth address | Rebuild: the address is part of the browser bundle |
| Migration refuses to run | An applied file was edited; restore it and add a new one |
| Web does not start | `docker compose logs migrate`; web waits for it to finish |
| Every integration fails after a restore | `ENCRYPTION_KEY` differs from the one that saved the keys |
| API answers 401 | The key is wrong, expired or revoked, or its owner left the workspace |
| API answers 429 | More than 120 requests in a minute with one key |
| Codex or Claude Code cannot connect | The address must end in `/api/mcp`, and the environment variable with the key must be set where the agent runs |
| Port 3000 or 8000 is in use | Stop the other program, or change the left-hand port in `docker-compose.yml` |
