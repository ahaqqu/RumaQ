#!/usr/bin/env bash
# Pre-push gate for agents and humans: regenerate the v1 API docs and the typed
# API client, and the v2 OpenAPI documents, then fail on drift.
#
# The v1 artifacts are generated from the backend routes, the contract and the
# codegen tool (reaches.sh api); the v2 documents from server/ and
# scripts/docs.sh (reaches.sh api-server). A change set that reaches none of
# them skips the regeneration — a docs, frontend or test-only push finishes in
# under a second. `--all` forces every gate.
#
# Styling is owned by the commit hook, and the full CI gate stays on GitHub —
# do not run scripts/github/ci.sh by hand (see the pr-creation skill).
#
#   ./scripts/check.sh [--all]
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
. "$ROOT_DIR/scripts/lib/quiet.sh"

cd "$ROOT_DIR"

# One change-set resolution for the reach checks and all gates.
CHANGED_PATHS=$(bash scripts/github/changed-paths.sh || true)
export CHANGED_PATHS

force=false
if [ "${1:-}" = "--all" ]; then
  force=true
fi

# reach <target> — reaches.sh's verdict WORD (run|skip). An errored gate or an
# unknown word fails the check, never reads as a skip (audit M1).
reach() {
  local target=$1 out verdict
  out=$(bash scripts/github/reaches.sh "$target") || {
    echo "check: reaches.sh $target errored — failing the check" >&2
    exit 1
  }
  verdict=${out%%[[:space:]]*}
  case "$verdict" in
    run | skip) printf '%s\n' "$verdict" ;;
    *) echo "check: unknown reach verdict for $target: $out" >&2; exit 1 ;;
  esac
}

api_verdict=skip
server_verdict=skip
if ! $force; then
  api_verdict=$(reach api)
  server_verdict=$(reach api-server)
  if [ "$api_verdict" = skip ] && [ "$server_verdict" = skip ]; then
    echo "check: change set cannot reach any generated document — skipped (use --all to force)"
    exit 0
  fi
fi

failures=0

if $force || [ "$api_verdict" = run ]; then
  q_run "docs drift" "test-results/check-docs.log" \
    bash -c 'bash scripts/docs.sh && git diff --exit-code docs/API.md' \
    || failures=$((failures + 1))

  q_run "codegen drift" "test-results/check-codegen.log" \
    bash -c 'bunx vp run api:codegen && git diff --exit-code frontend/openapi.json frontend/src/lib/api-client' \
    || failures=$((failures + 1))
fi

if $force || [ "$server_verdict" = run ]; then
  q_run "server OpenAPI drift" "test-results/check-server-openapi.log" \
    bash -c 'bun run --cwd server openapi && git diff --exit-code server/openapi' \
    || failures=$((failures + 1))
fi

if [ "$failures" -eq 0 ]; then
  echo "check: ok"
  exit 0
fi

echo "check: $failures gate(s) failed — the failing lines are above, the full output is in test-results/" >&2
exit 1
