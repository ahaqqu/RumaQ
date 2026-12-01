#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
. "$ROOT_DIR/scripts/lib/quiet.sh"

WORKSPACE="${1:-all}"
shift || true

# --watch is interactive: stream it instead of capturing a log.
interactive=false
for arg in "$@"; do
  case "$arg" in --watch | -w) interactive=true ;; esac
done

run() {
  local label=$1
  shift
  local args=("$@")
  local have_reporter=false
  for arg in "${args[@]}"; do
    case "$arg" in --reporter | --reporter=*) have_reporter=true ;; esac
  done
  $have_reporter || args+=(--reporter=dot)

  if $interactive; then
    (cd "$ROOT_DIR" && exec bunx vp test "${args[@]}")
  fi
  (cd "$ROOT_DIR" && q_run "$label" "test-results/unit-$label.log" bunx vp test "${args[@]}")
}

# run_server — the v2 suite (Phase 2, #763): `bun test` from server/ on a real
# PostgreSQL 17 + pgvector + pg_trgm. It fails rather than skips: without
# RUMAQ_TEST_PG_ADMIN_URL the database is started from server/compose.yaml
# (Docker required); with it, that database is used as is, reachable or not.
# The log lives under the root test-results/ on purpose — nothing is written
# under server/.
run_server() {
  local started_pg=false status=0 count
  if [ -z "${RUMAQ_TEST_PG_ADMIN_URL:-}" ]; then
    export RUMAQ_TEST_PG_PROJECT="rumaq-test-pg-$$"
    # Teardown on every exit — a failing suite, an interrupt, a Ctrl-C, and a
    # failed `up` itself: the compose project must not outlive the run.
    trap 'bash "$ROOT_DIR/scripts/test/server-pg.sh" down' EXIT
    RUMAQ_TEST_PG_ADMIN_URL=$(bash "$ROOT_DIR/scripts/test/server-pg.sh" up)
    export RUMAQ_TEST_PG_ADMIN_URL
    started_pg=true
  fi
  if $interactive; then
    # Watch mode on the same database. No `exec`: the shell must stay alive
    # so the EXIT trap stops the database when the session ends.
    (cd "$ROOT_DIR/server" && bun test --watch "$@")
    return $?
  fi
  (cd "$ROOT_DIR/server" && q_run server "$ROOT_DIR/test-results/unit-server.log" bun test "$@") || status=$?
  if $started_pg; then
    bash "$ROOT_DIR/scripts/test/server-pg.sh" down
    trap - EXIT
  fi
  # No silent skip: more than zero PG-backed tests must have started, whatever
  # bun test's own exit code says (design-phase2-architecture.md:179).
  count=$(grep -c '^pg-backed test started$' "$ROOT_DIR/test-results/unit-server.log" || true)
  count=${count:-0}
  echo "  pg-backed tests ran: $count"
  if [ "$count" -eq 0 ]; then
    echo "  FAIL  unit server: no PG-backed test ran — failing (ahaqqu/RumaQ #763)" >&2
    exit 1
  fi
  return "$status"
}

# run_web — the v2 web suite (Phase 3, #764): `vp test` inside web/.
# In P3-1 (before P3-2 creates web/package.json), `all` guards this call on
# web/package.json existing; explicit `unit web` fails cleanly if absent.
run_web() {
  if [ ! -f "$ROOT_DIR/web/package.json" ]; then
    echo "  FAIL  unit web: web/package.json not found" >&2
    exit 1
  fi
  if $interactive; then
    (cd "$ROOT_DIR/web" && bunx vp test "$@")
    return $?
  fi
  local args=("$@")
  local have_reporter=false
  for arg in "${args[@]}"; do
    case "$arg" in --reporter | --reporter=*) have_reporter=true ;; esac
  done
  $have_reporter || args+=(--reporter=dot)
  (cd "$ROOT_DIR/web" && q_run web "$ROOT_DIR/test-results/unit-web.log" bunx vp test "${args[@]}")
}

case "$WORKSPACE" in
  frontend)
    # frontend-dom (api.test.js) runs on the default forks pool — see
    # vite.config.ts (#351): under vmThreads the jsdom window is the VM
    # global, so its unforgeable window.location cannot be redefined.
    run frontend --project frontend --project frontend-dom "$@"
    ;;
  backend)
    run backend --project backend "$@"
    ;;
  server)
    run_server "$@"
    ;;
  web)
    run_web "$@"
    ;;
  all)
    run frontend --project frontend --project frontend-dom "$@"
    run backend --project backend "$@"
    run_server "$@"
    if [ -f "$ROOT_DIR/web/package.json" ]; then
      run_web "$@"
    fi
    ;;
  *)
    echo "Usage: $0 [frontend|backend|server|web|all] [vitest args...]"
    exit 1
    ;;
esac
