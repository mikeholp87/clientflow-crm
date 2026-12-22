#!/usr/bin/env bash
# First installation on Debian, Ubuntu Server or any VPS with Docker.
# Usage: deploy/install.sh https://crm.example.com https://auth.example.com
set -euo pipefail
. "$(dirname "$0")/lib.sh"
need() { echo "$1" >&2; exit 1; }
command -v docker >/dev/null || need "Docker is missing. Install Docker Engine with the Compose plugin: https://docs.docker.com/engine/install/"
docker compose version >/dev/null 2>&1 || need "The Docker Compose plugin is missing: https://docs.docker.com/compose/install/linux/"
docker info >/dev/null 2>&1 || need "Docker is not running, or this user may not use it."
command -v curl >/dev/null || need "curl is missing: apt install curl"
if [ ! -f .env ]; then
  [ $# -eq 2 ] || need "Usage: deploy/install.sh https://crm.example.com https://auth.example.com"
  # Runs in a container, so the server needs no Node.js.
  docker run --rm --user "$(id -u):$(id -g)" -v "$PWD:/work" -w /work node:24-slim node deploy/setup.mjs "$1" "$2"
fi
grep -Eq '^SMTP_HOST=.+' .env || need "Fill in the SMTP_ values in .env, then run this again. Without them nobody can confirm an account."
docker compose up -d --build
echo "Waiting for the web app, the database and the worker"
healthy || { docker compose ps; need "Not healthy yet. See: docker compose logs migrate web worker"; }
echo "Running on 127.0.0.1:3000 and 127.0.0.1:8000. Put a TLS proxy in front; deploy/Caddyfile.example has one."
