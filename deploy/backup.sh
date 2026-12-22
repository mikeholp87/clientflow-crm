#!/usr/bin/env bash
# Usage: deploy/backup.sh [directory]     docker compose, run on the host
#        DATABASE_ADMIN_URL=postgres://... deploy/backup.sh [directory]
# KEEP_DAYS=30 also deletes backups made by this script in that directory that are older than 30 days.
set -euo pipefail
dir="$(mkdir -p "${1:-backups}" && cd "${1:-backups}" && pwd)"; chmod 700 "$dir"
. "$(dirname "$0")/lib.sh"
umask 077
file="$dir/crm-$(date -u +%Y%m%dT%H%M%SZ).dump"
trap 'rm -f "$file.part"' EXIT
pg pg_dump -Fc "$DATABASE_ADMIN_URL" > "$file.part"
pg pg_restore -l < "$file.part" > /dev/null
mv "$file.part" "$file"
if [ -n "${KEEP_DAYS:-}" ]; then find "$dir" -maxdepth 1 -type f -name 'crm-????????T??????Z.dump' -mtime "+$((KEEP_DAYS))" -delete; fi
echo "$file"
