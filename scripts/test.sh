#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SUITE="${1:-all}"
shift || true

case "$SUITE" in
  unit)
    exec "$ROOT_DIR/scripts/test/unit.sh" "$@"
    ;;
  automation-local)
    exec "$ROOT_DIR/scripts/test/automation-local.sh" "$@"
    ;;
  automation-live)
    exec "$ROOT_DIR/scripts/test/automation-live.sh" "$@"
    ;;
  deploy)
    # Offline guard for the deploy surface (ahaqqu/RumaQ#456): CI must never
    # write the operator-owned HAQITA_INGEST_SECRET Worker secret.
    exec "$ROOT_DIR/scripts/test/deploy-secrets.sh" "$@"
    ;;
  deploy-vps)
    # Offline guard for the v2 VPS deploy target (#763: R10): argument
    # handling, the missing-key refusal, the dry-run plan, the
    # dispatch-only workflow gate and the secret wiring — no network.
    exec "$ROOT_DIR/scripts/test/deploy-vps.sh" "$@"
    ;;
  deploy-scope)
    # Offline guard for the production-deploy scope rule (#763): a change set
    # under server/ (v2) alone never deploys the v1 Worker; anything else, a
    # mixed change set and an unknown previous head deploy.
    exec "$ROOT_DIR/scripts/test/needs-deploy.sh" "$@"
    ;;
  migrations)
    # Offline guard for the append-only migration rule (#763: R4a): a
    # changed path under server/migrations/ must be an added file; a
    # modified, deleted or renamed migration and an unknown change set
    # fail. The ledger checksums are the second net, on the host.
    exec "$ROOT_DIR/scripts/test/migrations.sh" "$@"
    ;;
  freshness)
    # Offline guard for the price-freshness probe (ahaqqu/RumaQ#536): the
    # consecutive-failed-run branch must fire with zero observations, and the
    # staleness branch must keep its behaviour. Canned responses, no network.
    exec "$ROOT_DIR/scripts/test/price-freshness.sh" "$@"
    ;;
  smoke-scope)
    # Offline guard for the worker-smoke scope rule: docs, skills, automation
    # tests and Markdown cannot change the bundle, so the workerd boot skips
    # them; anything else runs it.
    exec "$ROOT_DIR/scripts/test/worker-smoke-scope.sh" "$@"
    ;;
  lighthouse-scope)
    # Offline guard for the Lighthouse scope rule: docs, backend, contract,
    # codegen tools and most scripts cannot reach the frontend bundle, so the
    # audit skips them; a frontend, lockfile, or build-script change runs it.
    exec "$ROOT_DIR/scripts/test/lighthouse-scope.sh" "$@"
    ;;
  unit-test-scope)
    # Offline guard for the unit-test scope rules: a suite skips change sets
    # that cannot reach its workspace, with the parity edge (backend/src/
    # plugins/ runs the frontend suite) and contract/ running the backend.
    exec "$ROOT_DIR/scripts/test/unit-test-scope.sh" "$@"
    ;;
  automation-stack)
    # Offline guard for the automation Docker stack (#356): per-invocation
    # project identity, toolchain digest, readiness classification, backoff
    # and label teardown — shell shims only, no Docker, no network.
    exec "$ROOT_DIR/scripts/test/automation-stack.sh" "$@"
    ;;
  e2e-smoke)
    # Offline guard for the fast PR E2E smoke subset (#657): pins 3-5 @smoke
    # scenarios and one anchor per smoke/add-receipt/prices-explorer feature,
    # so the fast mode cannot silently grow, shrink or lose a risk class.
    exec "$ROOT_DIR/scripts/test/e2e-smoke.sh" "$@"
    ;;
  e2e-smoke-scope)
    # Offline guard for the PR smoke's scope rule (#657 phase 2): docs,
    # skills, Markdown and repo meta skip; app/automation/lockfile/unknown
    # paths run, and an unavailable change set runs (fail safe).
    exec "$ROOT_DIR/scripts/test/e2e-smoke-scope.sh" "$@"
    ;;
  ci-scope)
    # Offline guard for ci.sh's docs/non-code fast path: docs, skills,
    # Markdown and repo meta skip every code gate; code, config, scripts and
    # unknown paths run them, and generated docs/API.md runs the drift checks.
    exec "$ROOT_DIR/scripts/test/ci-scope.sh" "$@"
    ;;
  changed-paths)
    # Offline guard for the change-set resolver: a PR behind its base must
    # report only its own paths, and an unavailable base must stay unknown so
    # the callers fail safe (#695).
    exec "$ROOT_DIR/scripts/test/changed-paths.sh" "$@"
    ;;
  reaches)
    # Offline guard for the generated-artifact reach rules: docs/API.md and the
    # typed client regenerate only for route/contract/codegen changes, and the
    # dependency audit only for manifest or lockfile changes.
    # The v2 documents (api-server) and the server/ audit (deps-server) follow
    # the same rule.
    exec "$ROOT_DIR/scripts/test/reaches.sh" "$@"
    ;;
  all)
    "$ROOT_DIR/scripts/test/deploy-secrets.sh" "$@"
    "$ROOT_DIR/scripts/test/deploy-vps.sh" "$@"
    "$ROOT_DIR/scripts/test/needs-deploy.sh" "$@"
    "$ROOT_DIR/scripts/test/migrations.sh" "$@"
    "$ROOT_DIR/scripts/test/changed-paths.sh" "$@"
    "$ROOT_DIR/scripts/test/reaches.sh" "$@"
    "$ROOT_DIR/scripts/test/worker-smoke-scope.sh" "$@"
    "$ROOT_DIR/scripts/test/lighthouse-scope.sh" "$@"
    "$ROOT_DIR/scripts/test/unit-test-scope.sh" "$@"
    "$ROOT_DIR/scripts/test/price-freshness.sh" "$@"
    "$ROOT_DIR/scripts/test/automation-stack.sh" "$@"
    "$ROOT_DIR/scripts/test/e2e-smoke.sh" "$@"
    "$ROOT_DIR/scripts/test/e2e-smoke-scope.sh" "$@"
    "$ROOT_DIR/scripts/test/ci-scope.sh" "$@"
    "$ROOT_DIR/scripts/test/unit.sh" "$@"
    "$ROOT_DIR/scripts/test/automation-local.sh" "$@"
    "$ROOT_DIR/scripts/test/automation-live.sh" "$@"
    ;;
  *)
    echo "Usage: $0 [unit|automation-local|automation-live|deploy|deploy-vps|deploy-scope|migrations|freshness|smoke-scope|lighthouse-scope|unit-test-scope|automation-stack|e2e-smoke|e2e-smoke-scope|ci-scope|changed-paths|reaches|all]"
    exit 1
    ;;
esac
