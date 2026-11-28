#!/usr/bin/env bash
set -euo pipefail

# Starts and stops the v2 test PostgreSQL (server/compose.yaml) for
# `./scripts/test.sh unit server` when no database is already reachable
# (Phase 2, #763).
#
#   server-pg.sh up     prints RUMAQ_TEST_PG_ADMIN_URL on stdout
#   server-pg.sh down   removes the container (idempotent)
#
# RUMAQ_TEST_PG_PROJECT names the compose project. A caller that exports it
# pairs its own up/down; the default is unique per process, so a bare `down`
# without it would look at a different project.
#
# No skip: if Docker is missing or the database never gets healthy, `up`
# exits non-zero and the suite fails (design-phase2-architecture.md:179).

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
COMPOSE_FILE="$ROOT_DIR/server/compose.yaml"
PROJECT="${RUMAQ_TEST_PG_PROJECT:-rumaq-test-pg-$$}"
SERVICE=pg

compose() { docker compose -p "$PROJECT" -f "$COMPOSE_FILE" "$@"; }

case "${1:-}" in
  up)
    [ -f "$COMPOSE_FILE" ] || {
      echo "server-pg: $COMPOSE_FILE is missing" >&2
      exit 3
    }
    compose up -d --wait
    port=$(compose port "$SERVICE" 5432 | sed 's/.*://')
    echo "postgres://postgres:postgres@127.0.0.1:${port}/postgres"
    ;;
  down)
    [ -f "$COMPOSE_FILE" ] || exit 0
    compose down --remove-orphans
    ;;
  *)
    echo "usage: server-pg.sh <up|down>" >&2
    exit 2
    ;;
esac
