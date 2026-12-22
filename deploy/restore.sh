#!/usr/bin/env bash
# Usage: DATABASE_ADMIN_URL=postgres://.../new_empty_database deploy/restore.sh file.dump
# Restores only into a database without CRM tables, so it can never overwrite live data. Run supabase/bootstrap.sql on a new cluster first.
set -euo pipefail
if [ "$(psql -qAt "$DATABASE_ADMIN_URL" -c "select to_regclass('public.organizations') is not null")" = t ]; then echo "Refusing: this database already has CRM tables." >&2; exit 1; fi
psql -q "$DATABASE_ADMIN_URL" -c 'drop schema if exists auth'
pg_restore --exit-on-error -d "$DATABASE_ADMIN_URL" "$1"
echo "Restored. Point DATABASE_URL and DATABASE_ADMIN_URL at this database and restart web and worker."
