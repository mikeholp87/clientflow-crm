#!/usr/bin/env bash
# Rebuilds the throwaway crm_test database on the local dev cluster: auth schema copied from Supabase Auth, then our migrations.
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${1:-crm_test}"
case "$DB" in crm_test*) ;; *) echo "refusing: $DB is not a test database" >&2; exit 1;; esac
ADMIN="${TEST_PG_ADMIN:-postgres://postgres@127.0.0.1:${DEV_PG_PORT:-54329}}"
psql -q "$ADMIN/postgres" -c "drop database if exists $DB with (force)" -c "create database $DB template template0" 2>/dev/null
pg_dump -s -n auth "$ADMIN/postgres" | grep -v on_auth_user | psql -q -v ON_ERROR_STOP=1 "$ADMIN/$DB" >/dev/null
DATABASE_ADMIN_URL="$ADMIN/$DB" node scripts/migrate.mjs >/dev/null
echo "$DB ready"
