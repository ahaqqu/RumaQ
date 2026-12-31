#!/usr/bin/env bash
set -euo pipefail

# Offline guard for the local `./scripts/test.sh affected` selection
# (scripts/test/affected.sh): docs/non-code skips everything; a web change
# runs the guards + unit scripts + unit web only; a server change runs unit
# server only; an unknown path runs both. Uses stubs for every suite and
# CHANGED_PATHS, so no git, bun, or real test runs.

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
failures=0

pass() { printf '  ok    %s\n' "$1"; }

fail() {
  printf '  FAIL  %s (ahaqqu/RumaQ affected scope)\n' "$1" >&2
  failures=$((failures + 1))
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/repo/scripts/github/lib" "$tmp/repo/scripts/test"
cp "$ROOT_DIR/scripts/test.sh" "$tmp/repo/scripts/test.sh"
cp "$ROOT_DIR/scripts/test/affected.sh" "$tmp/repo/scripts/test/affected.sh"
cp "$ROOT_DIR/scripts/github/changed-paths.sh" "$ROOT_DIR/scripts/github/ci-scope.sh" \
  "$ROOT_DIR/scripts/github/unit-test-scope.sh" "$ROOT_DIR/scripts/github/skippable-paths.txt" \
  "$tmp/repo/scripts/github/"
cp "$ROOT_DIR/scripts/github/lib/scope-verdict.sh" "$tmp/repo/scripts/github/lib/"

for suite in deploy-vps migrations changed-paths unit-test-scope e2e-scope reaches ci-scope affected-scope e2e-local; do
  printf '#!/usr/bin/env bash\necho "guard %s"\n' "$suite" >"$tmp/repo/scripts/test/$suite.sh"
  chmod +x "$tmp/repo/scripts/test/$suite.sh"
done
printf '#!/usr/bin/env bash\necho "unit $1"\n' >"$tmp/repo/scripts/test/unit.sh"
chmod +x "$tmp/repo/scripts/test/unit.sh"

run_affected() {
  (cd "$tmp/repo" && CHANGED_PATHS=$1 bash scripts/test.sh affected 2>&1)
}

out="$(run_affected $'docs/QA.md\nREADME.md')" && code=0 || code=$?
if [ "$code" -eq 0 ] && printf '%s' "$out" | grep -q 'skip  affected: docs/non-code' &&
  ! printf '%s' "$out" | grep -qE '^(guard|unit) '; then
  pass 'docs/non-code skips every unit suite and guard'
else
  fail "docs/non-code skips every unit suite and guard (exit $code, stdout: ${out:-<empty>})"
fi

out="$(run_affected 'LICENSE')" && code=0 || code=$?
if [ "$code" -eq 0 ] && printf '%s' "$out" | grep -q 'skip  affected: docs/non-code' &&
  ! printf '%s' "$out" | grep -qE '^(guard|unit) '; then
  pass 'repo meta skips every unit suite and guard'
else
  fail "repo meta skips every unit suite and guard (exit $code, stdout: ${out:-<empty>})"
fi

out="$(run_affected 'web/src/App.tsx')" && code=0 || code=$?
if [ "$code" -eq 0 ] && printf '%s' "$out" | grep -q '^unit web$' &&
  ! printf '%s' "$out" | grep -q '^unit server$' &&
  printf '%s' "$out" | grep -q '^guard changed-paths$' &&
  printf '%s' "$out" | grep -q '^unit scripts$'; then
  pass 'web change runs guards, unit scripts, unit web only'
else
  fail "web change runs guards, unit scripts, unit web only (exit $code, stdout: ${out:-<empty>})"
fi

out="$(run_affected 'server/src/index.ts')" && code=0 || code=$?
if [ "$code" -eq 0 ] && printf '%s' "$out" | grep -q '^unit server$' &&
  ! printf '%s' "$out" | grep -q '^unit web$'; then
  pass 'server change runs unit server only'
else
  fail "server change runs unit server only (exit $code, stdout: ${out:-<empty>})"
fi

out="$(run_affected 'unknown/path.xyz')" && code=0 || code=$?
if [ "$code" -eq 0 ] && printf '%s' "$out" | grep -q '^unit server$' &&
  printf '%s' "$out" | grep -q '^unit web$'; then
  pass 'unknown path runs both unit suites (fail safe)'
else
  fail "unknown path runs both unit suites (exit $code, stdout: ${out:-<empty>})"
fi

if [ "$failures" -eq 0 ]; then
  echo 'affected scope: ok'
  exit 0
fi

echo "affected scope: $failures failure(s)" >&2
exit 1
