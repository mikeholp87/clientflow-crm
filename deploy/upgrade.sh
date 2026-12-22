#!/usr/bin/env bash
# Backs up, proves the backup, fetches the new version, migrates and restarts. Usage: deploy/upgrade.sh [backup directory]
set -euo pipefail
dir="$(mkdir -p "${1:-backups}" && cd "${1:-backups}" && pwd)"
. "$(dirname "$0")/lib.sh"
[ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "Tracked files were changed here. Commit or undo that first." >&2; exit 1; }
old="$(git rev-parse HEAD)"; file="$(deploy/backup.sh "$dir")"; deploy/verify-backup.sh "$file"
git pull --ff-only
docker compose build
docker compose up -d
if healthy; then echo "Upgraded from ${old:0:7} to $(git rev-parse --short HEAD). Backup: $file"; exit 0; fi
cat >&2 <<T
The new version is not healthy. See: docker compose logs migrate web worker
To go back: git checkout $old, then restore $file into a new database volume. DEPLOYMENT.md has the steps.
T
exit 1
