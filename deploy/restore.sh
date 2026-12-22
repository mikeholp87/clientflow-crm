#!/usr/bin/env bash
# Usage: deploy/restore.sh file.dump      docker compose, after "docker compose up -d db" on a new volume
#        DATABASE_ADMIN_URL=postgres://.../new_empty_database deploy/restore.sh file.dump
# Restores only into a database without CRM tables, so it can never overwrite live data. On a new cluster without docker, run supabase/bootstrap.sql first.
set -euo pipefail
file="$(realpath "$1")"
. "$(dirname "$0")/lib.sh"
if [ "$(pg psql -qAt "$DATABASE_ADMIN_URL" -c "select to_regclass('public.organizations') is not null")" = t ]; then echo "Refusing: this database already has CRM tables." >&2; exit 1; fi
pg psql -q "$DATABASE_ADMIN_URL" -c 'drop schema if exists auth'
pg pg_restore --exit-on-error -d "$DATABASE_ADMIN_URL" < "$file"
echo "Restored. Stored integration keys open only with the ENCRYPTION_KEY that was in use when the backup was made."
