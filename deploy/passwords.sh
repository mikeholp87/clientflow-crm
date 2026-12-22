#!/bin/sh
# Runs once, when the database volume is first created.
set -eu
psql -v ON_ERROR_STOP=1 -U postgres -v app="$APP_DB_PASSWORD" -v auth="$AUTH_DB_PASSWORD" <<'SQL'
alter role crm_app password :'app';
alter role supabase_auth_admin password :'auth';
SQL
