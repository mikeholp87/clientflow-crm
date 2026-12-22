#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
H="127.0.0.1:${DEV_PG_PORT:-54329}"
scripts/test-db.sh crm_test_perf
export DATABASE_URL="postgres://crm_app:dev@$H/crm_test_perf" DATABASE_ADMIN_URL="postgres://postgres@$H/crm_test_perf"
node --conditions=react-server --import tsx scripts/perf.ts "$@" && code=0 || code=$?
psql -q "postgres://postgres@$H/postgres" -c "drop database crm_test_perf with (force)"
exit $code
