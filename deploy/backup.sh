#!/usr/bin/env bash
# Usage: DATABASE_ADMIN_URL=postgres://... deploy/backup.sh [directory]
set -euo pipefail
dir="${1:-backups}"; mkdir -p "$dir"; chmod 700 "$dir"
file="$dir/crm-$(date -u +%Y%m%dT%H%M%SZ).dump"
umask 077
pg_dump -Fc -f "$file" "$DATABASE_ADMIN_URL"
pg_restore -l "$file" >/dev/null
echo "$file"
