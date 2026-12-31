#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SUITE="${1:-all}"
shift || true

case "$SUITE" in
  unit)
    exec "$ROOT_DIR/scripts/test/unit.sh" "$@"
    ;;
  affected)
    # Reachable unit suites + offline guards for the current change set
    # (the same ci-scope/unit-test-scope selection the PR gate uses).
    exec "$ROOT_DIR/scripts/test/affected.sh" "$@"
    ;;
  e2e)
    # Per-PR E2E lane, narrowed to the specs the change set selects.
    exec "$ROOT_DIR/scripts/test/e2e.sh" "$@"
    ;;
  deploy-vps)
    # Offline guard for the v2 VPS deploy target (#763: R10): argument
    # handling, the missing-key refusal, the dry-run plan, the
    # dispatch-only workflow gate and the secret wiring — no network.
    exec "$ROOT_DIR/scripts/test/deploy-vps.sh" "$@"
    ;;
  migrations)
    # Offline guard for the append-only migration rule (#763: R4a): a
    # changed path under server/migrations/ must be an added file; a
    # modified, deleted or renamed migration and an unknown change set
    # fail. The ledger checksums are the second net, on the host.
    exec "$ROOT_DIR/scripts/test/migrations.sh" "$@"
    ;;
  unit-test-scope)
    # Offline guard for the unit-test scope rules: a suite skips change sets
    # that cannot reach its workspace and fails safe on unknown paths.
    exec "$ROOT_DIR/scripts/test/unit-test-scope.sh" "$@"
    ;;
  e2e-scope)
    # Offline guard for the PR-lane e2e spec selection: changed web paths
    # select the specs whose covers they match, unknown paths run the full
    # PR lane, and unit tests / locale JSON / nightly-only specs select
    # nothing.
    exec "$ROOT_DIR/scripts/test/e2e-scope.sh" "$@"
    ;;
  ci-scope)
    # Offline guard for ci.sh's docs/non-code fast path: docs, skills,
    # Markdown and repo meta skip every code gate; code, config, scripts and
    # unknown paths run them.
    exec "$ROOT_DIR/scripts/test/ci-scope.sh" "$@"
    ;;
  affected-scope)
    # Offline guard for `test.sh affected`: the local selection mirrors the
    # CI unit gates and fails safe on unknown paths.
    exec "$ROOT_DIR/scripts/test/affected-scope.sh" "$@"
    ;;
  e2e-local)
    # Offline guard for the local `test.sh e2e` wrapper and the shared e2e
    # verdict/spec parser the PR workflow's web-qa lane uses.
    exec "$ROOT_DIR/scripts/test/e2e-local.sh" "$@"
    ;;
  changed-paths)
    # Offline guard for the change-set resolver: a PR behind its base must
    # report only its own paths, and an unavailable base must stay unknown so
    # the callers fail safe (#695).
    exec "$ROOT_DIR/scripts/test/changed-paths.sh" "$@"
    ;;
  reaches)
    # Offline guard for the generated-artifact reach rules: the v2 OpenAPI
    # documents (api-server), the v2 web types (api-web), and dependency audits
    # (deps, deps-server, deps-web).
    exec "$ROOT_DIR/scripts/test/reaches.sh" "$@"
    ;;
  all)
    "$ROOT_DIR/scripts/test/deploy-vps.sh" "$@"
    "$ROOT_DIR/scripts/test/migrations.sh" "$@"
    "$ROOT_DIR/scripts/test/changed-paths.sh" "$@"
    "$ROOT_DIR/scripts/test/reaches.sh" "$@"
    "$ROOT_DIR/scripts/test/unit-test-scope.sh" "$@"
    "$ROOT_DIR/scripts/test/e2e-scope.sh" "$@"
    "$ROOT_DIR/scripts/test/ci-scope.sh" "$@"
    "$ROOT_DIR/scripts/test/affected-scope.sh" "$@"
    "$ROOT_DIR/scripts/test/e2e-local.sh" "$@"
    "$ROOT_DIR/scripts/test/unit.sh" "$@"
    ;;
  *)
    echo "Usage: $0 [unit|affected|e2e|deploy-vps|migrations|unit-test-scope|e2e-scope|ci-scope|affected-scope|e2e-local|changed-paths|reaches|all]"
    exit 1
    ;;
esac
