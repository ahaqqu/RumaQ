#!/usr/bin/env bash
set -euo pipefail

# Offline guard for the ci.sh docs/non-code scope rule
# (scripts/github/ci-scope.sh).
#
# The offline guard suites, workspace installs, generators, unit suites and
# audits cannot be affected by docs, a skill, Markdown, LICENSE or .gitignore
# changes, so those change sets skip them. Anything else — server, web,
# scripts, a workflow, a lockfile, .gitattributes, or any unknown path — runs
# the code gates, and an empty or unavailable change set runs them too (fail
# safe).
#
# Offline only: the rule is exercised through --from-stdin, and the ci.sh
# wiring through a copy of ci.sh with stub style.sh/test.sh — no bun, no git,
# no network.

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
SCOPE="$ROOT_DIR/scripts/github/ci-scope.sh"
failures=0

pass() { printf '  ok    %s\n' "$1"; }

fail() {
  printf '  FAIL  %s (ahaqqu/RumaQ ci scope)\n' "$1" >&2
  failures=$((failures + 1))
}

expect() {
  local name=$1 want=$2 out got
  shift 2
  if out="$(printf '%s\n' "$@" | bash "$SCOPE" --from-stdin 2>/dev/null)"; then
    got=${out%%[[:space:]]*}
    case "$got" in
      run | skip) ;;
      *) got="bad-verdict:$got" ;;
    esac
  else
    got=error
  fi
  if [ "$got" = "$want" ]; then
    pass "$name"
  else
    fail "$name (want $want, got $got)"
  fi
}

expect_error() {
  local name=$1 out code=0
  shift
  out="$(bash "$SCOPE" "$@" 2>/dev/null </dev/null)" || code=$?
  if [ "$code" -ne 0 ] && [ -z "$out" ]; then
    pass "$name"
  else
    fail "$name (exit $code, stdout: ${out:-<empty>})"
  fi
}

expect 'docs page skips'        skip docs/QA.md
expect 'skill skips'            skip .agents/skills/code-audit/SKILL.md
expect 'root markdown skips'    skip README.md
expect 'agents markdown skips'  skip AGENTS.md
expect 'license skips'          skip LICENSE
expect 'gitignore skips'        skip .gitignore
expect 'issue template skips'   skip .github/ISSUE_TEMPLATE/bug_report.md
expect 'pr template skips'      skip .github/PULL_REQUEST_TEMPLATE.md
expect 'docs-only set skips'    skip docs/QA.md docs/TEST_STRATEGY.md README.md
expect 'android manifest skips' skip android/app/src/main/AndroidManifest.xml
expect 'android gradle skips'   skip android/app/build.gradle.kts
expect 'android-only set skips' skip android/app/src/main/AndroidManifest.xml android/app/build.gradle.kts

expect 'server runs'            run  server/src/index.ts
expect 'web runs'               run  web/src/App.tsx
expect 'script runs'            run  scripts/github/ci.sh
expect 'lockfile runs'          run  bun.lock
expect 'workflow runs'          run  .github/workflows/ci.yml
expect 'gitattributes runs'     run  .gitattributes
expect 'unknown path runs'      run  some/new/dir/file.xyz
expect 'docs beside code runs'  run  docs/QA.md server/src/index.ts
expect 'android beside server runs' run android/app/build.gradle.kts server/src/index.ts
expect 'android beside build script runs' run android/app/build.gradle.kts scripts/build-android.sh
expect 'empty set runs'         run  ''

# --- the verdict protocol itself (audit M1) ---
expect_error 'bad flag errors' --bogus

# --- the ci.sh wiring ---
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/repo/scripts/github/lib"
cp "$ROOT_DIR/scripts/github/ci.sh" "$ROOT_DIR/scripts/github/ci-scope.sh" \
  "$ROOT_DIR/scripts/github/changed-paths.sh" "$ROOT_DIR/scripts/github/unit-test-scope.sh" \
  "$ROOT_DIR/scripts/github/reaches.sh" "$ROOT_DIR/scripts/github/skippable-paths.txt" \
  "$tmp/repo/scripts/github/"
cp "$ROOT_DIR/scripts/github/lib/scope-verdict.sh" "$tmp/repo/scripts/github/lib/"
printf '#!/usr/bin/env bash\necho "style check: $*"\n' >"$tmp/repo/scripts/style.sh"
printf '#!/usr/bin/env bash\necho "guard suite: $*"\nexit 1\n' >"$tmp/repo/scripts/test.sh"
chmod +x "$tmp/repo/scripts/test.sh"

ci_run() {
  (cd "$tmp/repo" && CHANGED_PATHS=$1 bash scripts/github/ci.sh 2>/dev/null)
}

out="$(ci_run $'docs/QA.md\nREADME.md')" && code=0 || code=$?
if [ "$code" -eq 0 ] && printf '%s' "$out" | grep -q 'style check: --check' &&
  printf '%s' "$out" | grep -q '=== CI: passed ===' &&
  ! printf '%s' "$out" | grep -q 'guard suite:'; then
  pass 'ci.sh ends after the style check on skip'
else
  fail "ci.sh ends after the style check on skip (exit $code, stdout: ${out:-<empty>})"
fi

out="$(ci_run server/src/index.ts)" && code=0 || code=$?
if [ "$code" -ne 0 ] && printf '%s' "$out" | grep -q 'guard suite: deploy-vps' &&
  ! printf '%s' "$out" | grep -q 'style check:'; then
  pass 'ci.sh runs the code gates on run'
else
  fail "ci.sh runs the code gates on run (exit $code, stdout: ${out:-<empty>})"
fi

# --- the ci.sh mode wiring (ci.yml's split PR gate) ---
# A success stub lets ci.sh reach the lane selection; bun/git are stubbed so
# no install, build or drift command runs.
printf '#!/usr/bin/env bash\necho "suite: $*"\n' >"$tmp/repo/scripts/test.sh"
chmod +x "$tmp/repo/scripts/test.sh"
mkdir -p "$tmp/bin"
printf '#!/usr/bin/env bash\nexit 0\n' >"$tmp/bin/bun"
printf '#!/usr/bin/env bash\nexit 0\n' >"$tmp/bin/git"
chmod +x "$tmp/bin/bun" "$tmp/bin/git"

ci_run_mode() {
  (cd "$tmp/repo" && CHANGED_PATHS=$1 PATH="$tmp/bin:$PATH" bash scripts/github/ci.sh "$2" 2>&1)
}

out="$(ci_run_mode 'web/src/App.tsx' code)" && code=0 || code=$?
if [ "$code" -eq 0 ] && ! printf '%s' "$out" | grep -q 'suite: unit web' &&
  ! printf '%s' "$out" | grep -q 'suite: unit server' &&
  printf '%s' "$out" | grep -q 'suite: unit scripts'; then
  pass 'ci.sh code runs static gates without the web or server suite'
else
  fail "ci.sh code runs static gates without the web or server suite (exit $code, stdout: ${out:-<empty>})"
fi

out="$(ci_run_mode 'web/src/App.tsx' web)" && code=0 || code=$?
if [ "$code" -eq 0 ] && printf '%s' "$out" | grep -q 'suite: unit web' &&
  ! printf '%s' "$out" | grep -q 'suite: unit server' &&
  ! printf '%s' "$out" | grep -q 'suite: unit scripts'; then
  pass 'ci.sh web runs only the web lane'
else
  fail "ci.sh web runs only the web lane (exit $code, stdout: ${out:-<empty>})"
fi

out="$(ci_run_mode 'web/src/App.tsx' server)" && code=0 || code=$?
if [ "$code" -eq 0 ] && printf '%s' "$out" | grep -q 'suite: unit server' &&
  ! printf '%s' "$out" | grep -q 'suite: unit web' &&
  ! printf '%s' "$out" | grep -q 'suite: deploy-vps'; then
  pass 'ci.sh server runs only the server lane'
else
  fail "ci.sh server runs only the server lane (exit $code, stdout: ${out:-<empty>})"
fi

out="$(ci_run_mode 'unknown/path.xyz' all)" && code=0 || code=$?
if [ "$code" -eq 0 ] && printf '%s' "$out" | grep -q 'suite: unit server' &&
  printf '%s' "$out" | grep -q 'suite: unit web'; then
  pass 'ci.sh all still runs both unit suites'
else
  fail "ci.sh all still runs both unit suites (exit $code, stdout: ${out:-<empty>})"
fi

out="$(ci_run_mode 'web/src/App.tsx' bogus)" && code=0 || code=$?
if [ "$code" -eq 2 ] && printf '%s' "$out" | grep -q 'usage:'; then
  pass 'ci.sh rejects an unknown mode'
else
  fail "ci.sh rejects an unknown mode (exit $code, stdout: ${out:-<empty>})"
fi

if [ "$failures" -eq 0 ]; then
  echo 'ci scope: ok'
  exit 0
fi

echo "ci scope: $failures failure(s)" >&2
exit 1
