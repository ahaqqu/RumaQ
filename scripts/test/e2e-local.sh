#!/usr/bin/env bash
set -euo pipefail

# Offline guard for the local `./scripts/test.sh e2e` wrapper
# (scripts/test/e2e.sh) and the shared e2e verdict/spec parser
# (scripts/github/e2e-selection.sh) that the PR workflow's web-qa lane also
# runs. The wrapper must skip on a skip verdict, forward the selected specs
# and env to bun, and fail on a malformed selection; the parser must fail
# rather than hand an empty spec list to Playwright.
#
# Offline only: e2e-scope.sh and bun are stubs in a throwaway repo, so no git,
# bun, or browser runs.

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
failures=0

pass() { printf '  ok    %s\n' "$1"; }

fail() {
  printf '  FAIL  %s (ahaqqu/RumaQ e2e local)\n' "$1" >&2
  failures=$((failures + 1))
}

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/repo/scripts/github" "$tmp/repo/scripts/test" "$tmp/repo/scripts/lib" \
  "$tmp/repo/web" "$tmp/bin"
cp "$ROOT_DIR/scripts/test.sh" "$tmp/repo/scripts/test.sh"
cp "$ROOT_DIR/scripts/test/e2e.sh" "$tmp/repo/scripts/test/e2e.sh"
cp "$ROOT_DIR/scripts/github/e2e-selection.sh" "$tmp/repo/scripts/github/e2e-selection.sh"
cp "$ROOT_DIR/scripts/lib/quiet.sh" "$tmp/repo/scripts/lib/quiet.sh"
chmod +x "$tmp/repo/scripts/test.sh" "$tmp/repo/scripts/test/e2e.sh"
web_dir=$(cd "$tmp/repo/web" && pwd -P)

# bun stub: records cwd, arguments and the lane env, and succeeds.
cat >"$tmp/bin/bun" <<'EOF'
#!/usr/bin/env bash
{
  printf 'cwd=%s\n' "$(pwd -P)"
  printf 'args=%s\n' "$*"
  printf 'E2E_SUITE=%s\n' "${E2E_SUITE:-}"
  printf 'E2E_LOCALES=%s\n' "${E2E_LOCALES:-}"
  printf 'E2E_SKIP_BUILD=%s\n' "${E2E_SKIP_BUILD:-}"
} >"${BUN_STUB_LOG:?}"
exit 0
EOF
chmod +x "$tmp/bin/bun"

scope="$tmp/repo/scripts/github/e2e-scope.sh"
stub_scope() {
  cat >"$scope"
  chmod +x "$scope"
}

# run_e2e [args...] — run the wrapper in the throwaway repo with the stub bun
# and e2e-scope; the caller's E2E_* env cannot leak into the assertion.
run_e2e() {
  rm -f "$tmp/bun.log" "$tmp/repo/test-results/e2e.log"
  (cd "$tmp/repo" &&
    env -u E2E_LOCALES -u E2E_SUITE -u E2E_SKIP_BUILD \
      BUN_STUB_LOG="$tmp/bun.log" PATH="$tmp/bin:$PATH" \
      bash scripts/test.sh e2e "$@" 2>&1)
}

# --- the wrapper ---
stub_scope <<'EOF'
#!/usr/bin/env bash
printf '%s\n' 'skip e2e-specs: the change set cannot reach the PR e2e lane'
exit 0
EOF
out="$(run_e2e)" && code=0 || code=$?
if [ "$code" -eq 0 ] && printf '%s' "$out" | grep -q 'skip  e2e-specs: the change set cannot reach the PR e2e lane' &&
  [ ! -e "$tmp/bun.log" ]; then
  pass 'skip verdict prints the reason and does not run bun'
else
  fail "skip verdict prints the reason and does not run bun (exit $code, stdout: ${out:-<empty>})"
fi

stub_scope <<'EOF'
#!/usr/bin/env bash
printf '%s\n' 'run e2e-specs: changed paths select 2 spec(s)'
printf '%s\n' 'e2e/a1-shopping-list-flows.spec.ts'
printf '%s\n' 'e2e/pwa-install-hint.spec.ts'
exit 0
EOF
out="$(run_e2e --grep foo)" && code=0 || code=$?
if [ "$code" -eq 0 ] && grep -qxF "cwd=$web_dir" "$tmp/bun.log" &&
  grep -qxF 'args=run e2e e2e/a1-shopping-list-flows.spec.ts e2e/pwa-install-hint.spec.ts --grep foo' "$tmp/bun.log" &&
  grep -qxF 'E2E_SUITE=pr' "$tmp/bun.log" &&
  grep -qxF 'E2E_LOCALES=id' "$tmp/bun.log" &&
  grep -qxF 'E2E_SKIP_BUILD=' "$tmp/bun.log"; then
  pass 'run forwards selected specs, extra args and the PR-lane env'
else
  fail "run forwards selected specs, extra args and the PR-lane env (exit $code, stdout: ${out:-<empty>}; bun log: $(cat "$tmp/bun.log" 2>/dev/null || echo '<none>'))"
fi

rm -f "$tmp/bun.log" "$tmp/repo/test-results/e2e.log"
out="$(cd "$tmp/repo" &&
  env -u E2E_SUITE -u E2E_SKIP_BUILD E2E_LOCALES=en \
    BUN_STUB_LOG="$tmp/bun.log" PATH="$tmp/bin:$PATH" \
    bash scripts/test.sh e2e 2>&1)" && code=0 || code=$?
if [ "$code" -eq 0 ] && grep -qxF 'E2E_LOCALES=en' "$tmp/bun.log" &&
  grep -qxF 'E2E_SUITE=pr' "$tmp/bun.log"; then
  pass 'an explicit E2E_LOCALES is preserved'
else
  fail "an explicit E2E_LOCALES is preserved (exit $code, stdout: ${out:-<empty>}; bun log: $(cat "$tmp/bun.log" 2>/dev/null || echo '<none>'))"
fi

stub_scope <<'EOF'
#!/usr/bin/env bash
printf '%s\n' 'run e2e-specs: no specs selected'
exit 0
EOF
out="$(run_e2e)" && code=0 || code=$?
if [ "$code" -ne 0 ] && printf '%s' "$out" | grep -q 'e2e-scope selected no specs' &&
  [ ! -e "$tmp/bun.log" ]; then
  pass 'a run verdict with no specs fails before bun'
else
  fail "a run verdict with no specs fails before bun (exit $code, stdout: ${out:-<empty>})"
fi

stub_scope <<'EOF'
#!/usr/bin/env bash
printf '%s\n' 'maybe e2e-specs: unknown protocol'
exit 0
EOF
out="$(run_e2e)" && code=0 || code=$?
if [ "$code" -ne 0 ] && printf '%s' "$out" | grep -q 'e2e-scope printed no verdict' &&
  [ ! -e "$tmp/bun.log" ]; then
  pass 'an unknown verdict fails before bun'
else
  fail "an unknown verdict fails before bun (exit $code, stdout: ${out:-<empty>})"
fi

stub_scope <<'EOF'
#!/usr/bin/env bash
exit 3
EOF
out="$(run_e2e)" && code=0 || code=$?
if [ "$code" -ne 0 ] && printf '%s' "$out" | grep -q 'e2e-scope gate errored' &&
  [ ! -e "$tmp/bun.log" ]; then
  pass 'an errored e2e-scope gate fails before bun'
else
  fail "an errored e2e-scope gate fails before bun (exit $code, stdout: ${out:-<empty>})"
fi

# --- the shared parser used by web-qa ---
run_selection() {
  : >"$tmp/github-output"
  (cd "$tmp/repo" && GITHUB_OUTPUT="$tmp/github-output" bash scripts/github/e2e-selection.sh --github-output 2>&1)
}

stub_scope <<'EOF'
#!/usr/bin/env bash
printf '%s\n' 'run e2e-specs: changed paths select 2 spec(s)'
printf '%s\n' 'e2e/a1-shopping-list-flows.spec.ts'
printf '%s\n' 'e2e/pwa-install-hint.spec.ts'
exit 0
EOF
out="$(run_selection)" && code=0 || code=$?
if [ "$code" -eq 0 ] &&
  [ "$(cat "$tmp/github-output")" = $'run=true\nspecs=e2e/a1-shopping-list-flows.spec.ts e2e/pwa-install-hint.spec.ts' ] &&
  printf '%s' "$out" | grep -q 'e2e-scope: run e2e-specs:'; then
  pass 'GitHub output gets run=true and the space-joined specs'
else
  fail "GitHub output gets run=true and the space-joined specs (exit $code, stdout: ${out:-<empty>}, output: $(cat "$tmp/github-output" 2>/dev/null || echo '<none>'))"
fi

stub_scope <<'EOF'
#!/usr/bin/env bash
printf '%s\n' 'skip e2e-specs: the change set cannot reach the PR e2e lane'
exit 0
EOF
out="$(run_selection)" && code=0 || code=$?
if [ "$code" -eq 0 ] && [ "$(cat "$tmp/github-output")" = 'run=false' ] &&
  printf '%s' "$out" | grep -q 'e2e: skipped for this change set'; then
  pass 'GitHub output gets run=false on skip'
else
  fail "GitHub output gets run=false on skip (exit $code, stdout: ${out:-<empty>}, output: $(cat "$tmp/github-output" 2>/dev/null || echo '<none>'))"
fi

stub_scope <<'EOF'
#!/usr/bin/env bash
printf '%s\n' 'run e2e-specs: no specs selected'
exit 0
EOF
out="$(run_selection)" && code=0 || code=$?
if [ "$code" -ne 0 ] && [ ! -s "$tmp/github-output" ] &&
  printf '%s' "$out" | grep -q 'selected no specs'; then
  pass 'a run with no specs fails without writing GITHUB_OUTPUT'
else
  fail "a run with no specs fails without writing GITHUB_OUTPUT (exit $code, stdout: ${out:-<empty>})"
fi

stub_scope <<'EOF'
#!/usr/bin/env bash
exit 3
EOF
out="$(run_selection)" && code=0 || code=$?
if [ "$code" -ne 0 ] && [ ! -s "$tmp/github-output" ] &&
  printf '%s' "$out" | grep -q 'e2e-scope gate errored'; then
  pass 'an errored e2e-scope gate fails without writing GITHUB_OUTPUT'
else
  fail "an errored e2e-scope gate fails without writing GITHUB_OUTPUT (exit $code, stdout: ${out:-<empty>})"
fi

# --- wiring and executable bits ---
if grep -q 'scripts/github/e2e-selection.sh --github-output' "$ROOT_DIR/.github/workflows/ci.yml"; then
  pass 'web-qa reads e2e-scope through the shared helper'
else
  fail 'web-qa must call scripts/github/e2e-selection.sh --github-output'
fi

if grep -q 'tail -n +2' "$ROOT_DIR/.github/workflows/ci.yml"; then
  fail 'ci.yml still duplicates e2e-scope verdict/spec parsing'
else
  pass 'ci.yml has no duplicate e2e-scope verdict/spec parser'
fi

for f in scripts/github/e2e-selection.sh scripts/test/e2e-local.sh; do
  if [ -x "$ROOT_DIR/$f" ]; then
    pass "$f is executable"
  else
    fail "$f must be executable (git update-index --chmod=+x)"
  fi
  if grep -F "$f" "$ROOT_DIR/.gitattributes" | grep -q 'mode=755'; then
    pass "$f is .gitattributes mode=755"
  else
    fail "$f must be .gitattributes mode=755"
  fi
done

if [ "$failures" -eq 0 ]; then
  echo 'e2e local: ok'
  exit 0
fi

echo "e2e local: $failures failure(s)" >&2
exit 1
