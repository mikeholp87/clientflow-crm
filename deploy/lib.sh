# Shared by the scripts here. With DATABASE_ADMIN_URL set they use the Postgres tools on this machine.
# Without it they run inside the database container of docker compose, over its local socket.
# A fixed locale: in some, "date" writes another calendar year into the file names.
export LC_ALL=C
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [ -n "${DATABASE_ADMIN_URL:-}" ]; then PG=(); else PG=(docker compose exec -T db); DATABASE_ADMIN_URL="postgresql:///postgres?user=postgres"; fi
pg() { "${PG[@]}" "$@"; }
# The same server, another database.
with_db() { sed -E "s#^(postgres(ql)?://[^/]*/)[^?]*#\1$1#" <<<"$DATABASE_ADMIN_URL"; }
healthy() { for _ in $(seq 60); do curl -fsS "${1:-http://127.0.0.1:3000}/api/health" 2>/dev/null | grep -q '"worker":"ok"' && return 0; sleep 3; done; return 1; }
