#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"

# The PR gate runs three lanes in parallel jobs and the fast lanes in one:
#   code   — static gates, script tests, audits (ci-code job, no PostgreSQL
#            service and no browser).
#   server — web build for the real-dist test + server unit suite (ci-server
#            job, gated by the workflow on unit-test-scope server).
#   web    — web unit suite + web build (ci-web job, gated by the workflow on
#            unit-test-scope web).
#   all    — every gate in one job, for pushes to main (deploy.yml).
# The required `ci` check is the aggregator job that needs the lanes, so a
# skipped lane can never hide a failed one.
MODE="${1:-all}"
if [ "$#" -gt 1 ]; then
  echo "usage: $0 [all|code|server|web]" >&2
  exit 2
fi
case "$MODE" in
  all | code | server | web) ;;
  *)
    echo "usage: $0 [all|code|server|web]" >&2
    exit 2
    ;;
esac

# server — the workflow has already resolved the change set and only starts
# this job when the suite is needed. It needs the generated web build for the
# real-dist test, then the PG-backed suite.
if [ "$MODE" = server ]; then
  echo "=== CI: install server/ ==="
  bun install --frozen-lockfile --cwd server
  echo "=== CI: install web/ ==="
  bun install --frozen-lockfile --cwd web
  echo "=== CI: build web for the server real-dist test ==="
  bun run --cwd web build
  echo "=== CI: server tests ==="
  "$ROOT_DIR/scripts/test.sh" unit server
  echo "=== CI: passed ==="
  exit 0
fi

# web — the workflow has already resolved the change set and only starts this
# job when the suite is needed. Unit tests and the production build run here;
# the static gates and dependency audits stay in ci-code.
if [ "$MODE" = web ]; then
  echo "=== CI: install web/ ==="
  bun install --frozen-lockfile --cwd web
  echo "=== CI: web tests ==="
  "$ROOT_DIR/scripts/test.sh" unit web
  echo "=== CI: web build ==="
  bun run --cwd web build
  echo "=== CI: passed ==="
  exit 0
fi

# Resolve the change set once: the gates below read CHANGED_PATHS instead of
# repeating the fetch, and on a shallow checkout the first resolution is the
# expensive one (it deepens to reach the merge base).
CHANGED_PATHS=$(bash "$ROOT_DIR/scripts/github/changed-paths.sh" || true)
export CHANGED_PATHS

# Scope gates answer "run" or "skip" as the first word of stdout and must
# never be consumed by an if: an errored gate (bad usage, a crash) exits
# non-zero and fails the job instead of reading as a skip (audit M1).
# scope_gate prints the gate's reason line to the log and echoes only the
# verdict word.
scope_gate() {
  local gate=$1 out verdict
  shift
  out="$(bash "$ROOT_DIR/scripts/github/$gate" "$@")" || {
    echo "  scope gate $gate errored — failing the job" >&2
    return 1
  }
  # The verdict is the WORD (first token), matched exactly: a stray line
  # before the verdict or a typo'd word ("runner") must fail the job, never
  # fall through a caller's case as neither run nor skip.
  verdict=${out%%[[:space:]]*}
  case "$verdict" in
    run | skip)
      printf '  %s\n' "$out" >&2
      printf '%s\n' "$verdict"
      ;;
    *)
      echo "  scope gate $gate printed no verdict: $out" >&2
      return 1
      ;;
  esac
}

# Docs/non-code fast path: docs, skills, Markdown and repository meta cannot
# reach any code gate, so end the job after the style check. The style check
# stays because vp check formats Markdown and skill files too.
ci_verdict=$(scope_gate ci-scope.sh) || exit 1
if [ "$ci_verdict" = skip ]; then
  echo "=== CI: docs/non-code change set — code gates skipped ==="
  echo "=== CI: style check ==="
  bash "$ROOT_DIR/scripts/style.sh" --check
  echo "=== CI: passed ==="
  exit 0
fi

echo "=== CI: vps deploy guard (#763: R10) ==="
# Offline: pins the v2 VPS target — the server vps grammar, the refusal
# without the deploy key, the dry-run plan, the dispatch-only workflow
# gate and the three v2 secrets by name (ahaqqu/RumaQ#791).
"$ROOT_DIR/scripts/test.sh" deploy-vps

echo "=== CI: append-only migrations guard (#763: R4a) ==="
"$ROOT_DIR/scripts/test.sh" migrations

echo "=== CI: change-set resolver guard ==="
"$ROOT_DIR/scripts/test.sh" changed-paths

echo "=== CI: unit-test scope guard ==="
# Offline: pins the rule unit-test-scope.sh applies — skip sets, the
# server/web cross-workspace edges, and the fail-safe empty set.
"$ROOT_DIR/scripts/test.sh" unit-test-scope

echo "=== CI: e2e scope guard ==="
# Offline: pins the PR-lane e2e spec selection e2e-scope.sh applies — map
# rows, fail-safe full lane, skip classes, and broken-map errors.
"$ROOT_DIR/scripts/test.sh" e2e-scope

echo "=== CI: artifact reach guard ==="
# Offline: pins the reach rules ci.sh itself consumes below — the v2 OpenAPI
# documents (api-server), the v2 web types (api-web), and all dependency trees
# (deps, deps-server, deps-web).
"$ROOT_DIR/scripts/test.sh" reaches

echo "=== CI: docs/non-code scope guard ==="
# Offline: pins the ci-scope rule this script uses above to skip code gates on
# docs/non-code change sets.
"$ROOT_DIR/scripts/test.sh" ci-scope

echo "=== CI: affected test selection guard ==="
# Offline: pins the local `scripts/test.sh affected` selection (the same
# ci-scope + unit-test-scope policy, without touching a real suite).
"$ROOT_DIR/scripts/test.sh" affected-scope

echo "=== CI: local e2e wrapper guard ==="
# Offline: pins the local `scripts/test.sh e2e` wrapper and the shared
# e2e verdict/spec parser the web-qa lane uses, without a browser.
"$ROOT_DIR/scripts/test.sh" e2e-local

echo "=== CI: install server/ ==="
# server/ is a standalone package with its own lockfile, not a root
# workspace. The root install's postinstall already ran it; this line keeps
# ci.sh correct on its own and fails fast on a stale server/bun.lock.
bun install --frozen-lockfile --cwd server

echo "=== CI: install web/ ==="
# web/ is a standalone package with its own lockfile, not a root
# workspace. The root install's postinstall already ran it; this line keeps
# ci.sh correct on its own and fails fast on a stale web/bun.lock.
bun install --frozen-lockfile --cwd web

echo "=== CI: style check ==="
bash "$ROOT_DIR/scripts/style.sh" --check

echo "=== CI: server OpenAPI drift ==="
server_docs_verdict=$(scope_gate reaches.sh api-server) || exit 1
case $server_docs_verdict in
  run)
    bun run --cwd server openapi
    git diff --exit-code server/openapi
    ;;
  skip) echo "  skip  server OpenAPI drift check for this change set" ;;
esac

echo "=== CI: web API types drift ==="
web_docs_verdict=$(scope_gate reaches.sh api-web) || exit 1
case $web_docs_verdict in
  run)
    bun run --cwd web api:types
    git diff --exit-code web/src/lib/api-types.gen.ts
    ;;
  skip) echo "  skip  web API types drift check for this change set" ;;
esac

echo "=== CI: script tests ==="
"$ROOT_DIR/scripts/test.sh" unit scripts

web_build_done=false
if [ "$MODE" = all ]; then
  echo "=== CI: server tests ==="
  # The v2 suite on a real PostgreSQL 17 + pgvector + pg_trgm (G1): it fails
  # rather than skips without a database (scripts/test/unit.sh, server case).
  server_verdict=$(scope_gate unit-test-scope.sh server) || exit 1
  case $server_verdict in
    run)
      # The server suite includes a real-dist web test that reads
      # web/dist/client/sw.js. Build web first so the generated Workbox precache
      # manifest is checked against the served routes in CI, not only locally
      # when a developer already has dist.
      echo "=== CI: build web for the server real-dist test ==="
      bun run --cwd web build
      web_build_done=true
      "$ROOT_DIR/scripts/test.sh" unit server
      ;;
    skip) echo "  skip  server tests for this change set" ;;
  esac
fi

# The PR gate runs the web tests/build in its own ci-web job (MODE=web), so
# this single-job mode only reaches them for main pushes (MODE=all).
if [ "$MODE" = all ]; then
  echo "=== CI: web tests ==="
  web_verdict=$(scope_gate unit-test-scope.sh web) || exit 1
  case $web_verdict in
    run)
      "$ROOT_DIR/scripts/test.sh" unit web
      if [ "$web_build_done" != true ]; then
        echo "=== CI: build web ==="
        bun run --cwd web build
      fi
      ;;
    skip) echo "  skip  web tests for this change set" ;;
  esac
fi

echo "=== CI: audit ==="
# Only a manifest or lockfile change can alter the installed tree.
audit_verdict=$(scope_gate reaches.sh deps) || exit 1
case $audit_verdict in
  run) bun audit --audit-level=critical ;;
  skip) echo "  skip  dependency audit for this change set" ;;
esac

echo "=== CI: server audit ==="
# server/ has its own lockfile: its tree is audited on its own inputs.
server_audit_verdict=$(scope_gate reaches.sh deps-server) || exit 1
case $server_audit_verdict in
  run) bun audit --cwd server --audit-level=critical ;;
  skip) echo "  skip  server dependency audit for this change set" ;;
esac

echo "=== CI: web audit ==="
# web/ has its own lockfile: its tree is audited on its own inputs.
web_audit_verdict=$(scope_gate reaches.sh deps-web) || exit 1
case $web_audit_verdict in
  run) bun audit --cwd web --audit-level=critical ;;
  skip) echo "  skip  web dependency audit for this change set" ;;
esac

echo "=== CI: passed ==="
