#!/usr/bin/env bash
# Pre-push gate for agents and humans: regenerate the v2 OpenAPI documents
# and the v2 web API types, then fail on drift.
#
# A change set that reaches neither skips the regeneration — a docs or
# unrelated push finishes in under a second. `--all` forces every gate.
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

server_verdict=skip
web_verdict=skip
if ! $force; then
  server_verdict=$(reach api-server)
  web_verdict=$(reach api-web)
  if [ "$server_verdict" = skip ] && [ "$web_verdict" = skip ]; then
    echo "check: change set cannot reach any generated document — skipped (use --all to force)"
    exit 0
  fi
fi

failures=0

if $force || [ "$server_verdict" = run ]; then
  q_run "server OpenAPI drift" "test-results/check-server-openapi.log" \
    bash -c 'bun run --cwd server openapi && git diff --exit-code server/openapi' \
    || failures=$((failures + 1))
fi

if $force || [ "$web_verdict" = run ]; then
  q_run "web API types drift" "test-results/check-web-api-types.log" \
    bash -c 'bun run --cwd web api:types && git diff --exit-code web/src/lib/api-types.gen.ts' \
    || failures=$((failures + 1))
fi

if [ "$failures" -eq 0 ]; then
  echo "check: ok"
  exit 0
fi

echo "check: $failures gate(s) failed — the failing lines are above, the full output is in test-results/" >&2
exit 1
