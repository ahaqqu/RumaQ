#!/usr/bin/env bash
# Runs the per-PR E2E lane (id locale) for the specs the current change set
# selects (scripts/github/e2e-scope.sh) — the same lane .github/workflows/ci.yml
# runs in web-qa. The nightly full matrix (both locales, geometry/a11y) stays
# `bun run --cwd web e2e` with E2E_SUITE/E2E_LOCALES unset.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
. "$ROOT_DIR/scripts/lib/quiet.sh"
. "$ROOT_DIR/scripts/github/e2e-selection.sh"

out="$(bash "$ROOT_DIR/scripts/github/e2e-scope.sh")" || {
  echo "  FAIL  e2e-scope gate errored" >&2
  exit 1
}
if ! e2e_selection_parse "$out"; then
  echo "  FAIL  e2e-scope $E2E_SELECTION_ERROR: $out" >&2
  exit 1
fi
case "$E2E_SELECTION_VERDICT" in
  run) specs=$E2E_SELECTION_SPECS ;;
  skip)
    printf '  skip  %s\n' "$E2E_SELECTION_REASON"
    exit 0
    ;;
esac

export E2E_SUITE=pr
export E2E_LOCALES="${E2E_LOCALES:-id}"

# shellcheck disable=SC2086
(cd "$ROOT_DIR/web" && q_run e2e "$ROOT_DIR/test-results/e2e.log" bun run e2e $specs "$@")
