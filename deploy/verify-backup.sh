#!/usr/bin/env bash
# Proves that a backup can be restored: loads it into a throwaway database on the same server, counts, and drops that database.
# Usage: deploy/verify-backup.sh file.dump      (same DATABASE_ADMIN_URL rule as backup.sh)
set -euo pipefail
file="$(realpath "$1")"
. "$(dirname "$0")/lib.sh"
name="crm_verify_$(date +%s)_$$"
pg psql -q "$DATABASE_ADMIN_URL" -c "create database $name"
trap 'pg psql -q "$DATABASE_ADMIN_URL" -c "drop database if exists $name"' EXIT
pg pg_restore --exit-on-error -d "$(with_db "$name")" < "$file"
pg psql -qAt "$(with_db "$name")" -c "select 'Backup is good: ' || (select count(*) from app.schema_migrations) || ' migrations, ' || (select count(*) from public.organizations) || ' workspaces, ' || (select count(*) from public.contacts) || ' contacts, ' || (select count(*) from auth.users) || ' users'"
