#!/usr/bin/env bash
# Runs the unit suites and offline CI guards the current change set can reach.
#
# The selection is the same policy scripts/github/ci.sh uses for the PR gate:
# ci-scope's docs/non-code fast path, then unit-test-scope's server/web rows.
# Style, generated-artifact drift, the web build, audits and E2E stay separate
# (`./scripts/style.sh --check`, `./scripts/check.sh`, `./scripts/test.sh e2e`).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"

if [ "$#" -ne 0 ]; then
  echo "usage: $0 affected" >&2
  exit 2
fi

# Resolve once; every gate below reads the exported set instead of repeating
# the fetch. An empty set is "unknown" and every gate fails safe to run.
CHANGED_PATHS=$(bash "$ROOT_DIR/scripts/github/changed-paths.sh" || true)
export CHANGED_PATHS

# Prints the gate's stdout (verdict + reason) to stderr and the verdict word to
# stdout. An errored gate fails the run instead of reading as a skip.
verdict() {
  local gate=$1 out word
  shift
  out="$(bash "$ROOT_DIR/scripts/github/$gate" "$@")" || {
    echo "  FAIL  scope gate $gate errored" >&2
    exit 1
  }
  word=${out%%[[:space:]]*}
  case "$word" in
    run | skip) printf '%s\n' "$out" >&2 ;;
    *)
      echo "  FAIL  scope gate $gate printed no verdict: $out" >&2
      exit 1
      ;;
  esac
  printf '%s\n' "$word"
}

ci_verdict=$(verdict ci-scope.sh)
if [ "$ci_verdict" = skip ]; then
  echo "  skip  affected: docs/non-code change set — no unit suites (style/check are separate)"
  exit 0
fi

# The same offline guard battery the CI PR gate runs; changed-paths is
# included because the selection itself depends on it.
for suite in deploy-vps migrations changed-paths unit-test-scope e2e-scope reaches ci-scope affected-scope e2e-local; do
  "$ROOT_DIR/scripts/test.sh" "$suite"
done

"$ROOT_DIR/scripts/test.sh" unit scripts

server_verdict=$(verdict unit-test-scope.sh server)
if [ "$server_verdict" = run ]; then
  "$ROOT_DIR/scripts/test.sh" unit server
else
  echo "  skip  unit server: change set cannot reach the server suite"
fi

web_verdict=$(verdict unit-test-scope.sh web)
if [ "$web_verdict" = run ]; then
  "$ROOT_DIR/scripts/test.sh" unit web
else
  echo "  skip  unit web: change set cannot reach the web suite"
fi
