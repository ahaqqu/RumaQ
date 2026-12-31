#!/usr/bin/env bash
# Runs the per-PR E2E lane (id locale) for the specs the current change set
# selects (scripts/github/e2e-scope.sh) — the same lane .github/workflows/ci.yml
# runs in web-qa. The nightly full matrix (both locales, geometry/a11y) stays
# `bun run --cwd web e2e` with E2E_SUITE/E2E_LOCALES unset.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
. "$ROOT_DIR/scripts/lib/quiet.sh"

out="$(bash "$ROOT_DIR/scripts/github/e2e-scope.sh")" || {
  echo "  FAIL  e2e-scope gate errored" >&2
  exit 1
}
verdict=${out%%[[:space:]]*}
case "$verdict" in
  run)
    specs="$(printf '%s\n' "$out" | tail -n +2 | tr '\n' ' ')"
    if [ -z "$specs" ]; then
      echo "  FAIL  e2e-scope selected no specs" >&2
      exit 1
    fi
    ;;
  skip)
    printf '  skip  %s\n' "${out#skip }"
    exit 0
    ;;
  *)
    echo "  FAIL  e2e-scope printed no verdict: $out" >&2
    exit 1
    ;;
esac

export E2E_SUITE=pr
export E2E_LOCALES="${E2E_LOCALES:-id}"

# shellcheck disable=SC2086
(cd "$ROOT_DIR/web" && q_run e2e "$ROOT_DIR/test-results/e2e.log" bun run e2e $specs "$@")
