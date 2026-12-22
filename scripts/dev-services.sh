#!/usr/bin/env bash
# Local development services without Docker: an isolated PostgreSQL cluster, Supabase Auth and Mailpit.
# Everything lives in .local/ and listens on loopback only. Usage: scripts/dev-services.sh start|stop|status
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD/.local"
PGPORT="${DEV_PG_PORT:-54329}"
AUTH_PORT="${DEV_AUTH_PORT:-54330}"
GATEWAY_PORT="${DEV_GATEWAY_PORT:-54331}"
SMTP_PORT="${DEV_SMTP_PORT:-54332}"
MAIL_UI_PORT="${DEV_MAIL_UI_PORT:-54333}"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
AUTH_VERSION=v2.200.0
AUTH_SHA=84447339cac18d6932a2fb849e021056c9e0a8a74a65c433cde9af16851dafe1
MAIL_VERSION=v1.35.1
MAIL_SHA=f4c0d62fcb32faa9747037990dc7667a255224055c9ed482511448fd85e94e20

[ -x "$PGBIN/initdb" ] || { echo "PostgreSQL 15+ server binaries not found (apt install postgresql). Set PGBIN." >&2; exit 1; }
[ -f .env.local ] || { echo ".env.local missing. Run: pnpm setup:env" >&2; exit 1; }
set -a; . ./.env.local; set +a

download() { # url sha file
  local tmp; tmp=$(mktemp -d)
  curl -fsSL "$1" -o "$tmp/a.tgz"
  echo "$2  $tmp/a.tgz" | sha256sum -c - >/dev/null
  tar xzf "$tmp/a.tgz" -C "$ROOT/bin"
  rm -r "$tmp"
}
alive() { [ -f "$ROOT/run/$1.pid" ] && kill -0 "$(cat "$ROOT/run/$1.pid")" 2>/dev/null; }
spawn() { # name command...
  local name=$1; shift
  alive "$name" && return
  nohup "$@" >"$ROOT/log/$name.log" 2>&1 </dev/null &
  echo $! >"$ROOT/run/$name.pid"
}
wait_for() { for _ in $(seq 1 60); do "$@" >/dev/null 2>&1 && return; sleep 0.25; done; echo "timed out: $*" >&2; exit 1; }

start() {
  mkdir -p "$ROOT"/{bin,log,run}
  [ -x "$ROOT/bin/auth" ] || download "https://github.com/supabase/auth/releases/download/$AUTH_VERSION/auth-$AUTH_VERSION-x86.tar.gz" $AUTH_SHA
  [ -x "$ROOT/bin/mailpit" ] || download "https://github.com/axllent/mailpit/releases/download/$MAIL_VERSION/mailpit-linux-amd64.tar.gz" $MAIL_SHA
  if [ ! -d "$ROOT/pg" ]; then
    "$PGBIN/initdb" -D "$ROOT/pg" -U postgres --auth=trust -E UTF8 --locale=C.UTF-8 >/dev/null
  fi
  "$PGBIN/pg_ctl" -D "$ROOT/pg" status >/dev/null || "$PGBIN/pg_ctl" -D "$ROOT/pg" -w -l "$ROOT/log/pg.log" \
    -o "-p $PGPORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=$ROOT/run" start >/dev/null
  psql -q -h 127.0.0.1 -p "$PGPORT" -U postgres -v ON_ERROR_STOP=1 -f supabase/bootstrap.sql
  spawn mailpit "$ROOT/bin/mailpit" --listen "127.0.0.1:$MAIL_UI_PORT" --smtp "127.0.0.1:$SMTP_PORT"
  spawn auth env -i PATH="$PATH" \
    GOTRUE_DB_DRIVER=postgres DATABASE_URL="postgres://supabase_auth_admin:dev@127.0.0.1:$PGPORT/postgres?sslmode=disable" \
    GOTRUE_API_HOST=127.0.0.1 PORT="$AUTH_PORT" API_EXTERNAL_URL="http://127.0.0.1:$GATEWAY_PORT/auth/v1" \
    GOTRUE_SITE_URL="$APP_URL" GOTRUE_URI_ALLOW_LIST="$APP_URL/**" \
    GOTRUE_JWT_SECRET="$SUPABASE_JWT_SECRET" GOTRUE_JWT_EXP=3600 GOTRUE_JWT_AUD=authenticated \
    GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated GOTRUE_JWT_ADMIN_ROLES=service_role \
    GOTRUE_DB_MIGRATIONS_PATH="$ROOT/bin/migrations" \
    GOTRUE_EXTERNAL_EMAIL_ENABLED=true GOTRUE_MAILER_AUTOCONFIRM=false GOTRUE_PASSWORD_MIN_LENGTH=10 \
    GOTRUE_SMTP_HOST=127.0.0.1 GOTRUE_SMTP_PORT="$SMTP_PORT" GOTRUE_SMTP_ADMIN_EMAIL=crm@example.test \
    GOTRUE_MAILER_URLPATHS_CONFIRMATION=/auth/v1/verify GOTRUE_MAILER_URLPATHS_INVITE=/auth/v1/verify \
    GOTRUE_MAILER_URLPATHS_RECOVERY=/auth/v1/verify GOTRUE_MAILER_URLPATHS_EMAIL_CHANGE=/auth/v1/verify \
    GOTRUE_SMTP_MAX_FREQUENCY=1s GOTRUE_RATE_LIMIT_EMAIL_SENT=1000 \
    GOTRUE_MFA_TOTP_ENROLL_ENABLED=true GOTRUE_MFA_TOTP_VERIFY_ENABLED=true \
    "$ROOT/bin/auth"
  spawn gateway env GATEWAY_PORT="$GATEWAY_PORT" AUTH_PORT="$AUTH_PORT" node scripts/auth-gateway.mjs
  wait_for curl -fs "http://127.0.0.1:$GATEWAY_PORT/auth/v1/health"
  status
}
stop() {
  for s in gateway auth mailpit; do alive $s && kill "$(cat "$ROOT/run/$s.pid")"; rm -f "$ROOT/run/$s.pid"; done
  "$PGBIN/pg_ctl" -D "$ROOT/pg" -m fast stop || true
}
status() {
  "$PGBIN/pg_ctl" -D "$ROOT/pg" status >/dev/null && echo "postgres  up  127.0.0.1:$PGPORT" || echo "postgres  down"
  for s in auth gateway mailpit; do alive $s && echo "$s  up" || echo "$s  down"; done
  echo "mail UI   http://127.0.0.1:$MAIL_UI_PORT"
}
case "${1:-}" in start) start;; stop) stop;; status) status;; *) echo "usage: $0 start|stop|status"; exit 2;; esac
