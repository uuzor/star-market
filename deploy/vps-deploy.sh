#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ ! -f .env.production || ! -f .env.keeper ]]; then
  echo "missing $ROOT/.env.production or $ROOT/.env.keeper" >&2
  echo "copy the deploy/*.example files and fill them in" >&2
  exit 1
fi

git pull --ff-only
docker compose --env-file .env.production up -d --build --remove-orphans
docker compose --env-file .env.production ps

for _ in $(seq 1 30); do
  if curl -fsS http://127.0.0.1/api/health >/dev/null; then
    echo "health check passed"
    exit 0
  fi
  sleep 2
done

echo "health check failed; inspect: docker compose --env-file .env.production logs api web" >&2
exit 1
