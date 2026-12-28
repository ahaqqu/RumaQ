#!/usr/bin/env bash
set -euo pipefail

# Offline guard for the ci.sh docs/non-code scope rule
# (scripts/github/ci-scope.sh).
#
# The offline guard suites, workspace installs, generators, unit suites,
# audits, build and smokes cannot be affected by docs, a skill, Markdown,
# LICENSE or .gitignore changes, so those change sets skip them. Anything
# else — frontend, backend, contract, server, web, automation, scripts, a
# workflow, a lockfile, .gitattributes, or any unknown path — runs the code
# gates, and an empty or unavailable change set runs them too (fail safe).
# Generated docs/API.md is an input to the drift check, so it runs too.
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

# expect <name> <run|skip> <path>...
# Asserts the verdict WORD — stdout's first token with exit 0, matched
# exactly (audit M1) — not an exit code: skip is a verdict now, not a
# non-zero exit, and a typo'd word is an error, not a run.
expect() {
  local name=$1 want=$2 out got
  shift 2
  if out="$(printf '%s\n' "$@" | bash "$SCOPE" --from-stdin 2>/dev/null)"; then
    # The verdict is the WORD (first token), matched exactly, the same way
    # every production consumer reads it (audit M1).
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

# expect_error <name> <gate args>... — a gate that cannot decide exits
# non-zero and prints NO verdict, so a caller consuming the word fails the
# job instead of skipping (audit M1).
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
expect 'generated API docs run' run  docs/API.md
expect 'skill skips'            skip .agents/skills/code-audit/SKILL.md
expect 'root markdown skips'    skip README.md
expect 'agents markdown skips'  skip AGENTS.md
expect 'license skips'          skip LICENSE
expect 'gitignore skips'        skip .gitignore
expect 'issue template skips'   skip .github/ISSUE_TEMPLATE/bug_report.md
expect 'pr template skips'      skip .github/PULL_REQUEST_TEMPLATE.md
expect 'docs-only set skips'    skip docs/QA.md docs/TEST_STRATEGY.md README.md

expect 'frontend runs'          run  frontend/src/App.tsx
expect 'backend runs'           run  backend/src/apps/api.ts
expect 'contract runs'          run  contract/src/index.ts
expect 'server runs'            run  server/src/index.ts
expect 'web runs'               run  web/src/App.tsx
expect 'automation runs'        run  automation/docker-compose.yml
expect 'script runs'            run  scripts/github/ci.sh
expect 'lockfile runs'          run  bun.lock
expect 'workflow runs'          run  .github/workflows/ci.yml
expect 'gitattributes runs'     run  .gitattributes
expect 'unknown path runs'      run  some/new/dir/file.xyz
expect 'docs beside code runs'  run  docs/QA.md backend/src/apps/api.ts
expect 'empty set runs'         run  ''

# --- the verdict protocol itself (audit M1) ---
expect_error 'bad flag errors' --bogus

# --- the ci.sh wiring ---
# A verdict is only as safe as its consumer: an inverted comparison in ci.sh
# would skip every code gate on code change sets, and the guard above runs
# after that early exit, so it could not catch it. A copy of the real ci.sh
# runs with the gate against stub style.sh/test.sh.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/repo/scripts/github/lib"
cp "$ROOT_DIR/scripts/github/ci.sh" "$ROOT_DIR/scripts/github/ci-scope.sh" \
  "$ROOT_DIR/scripts/github/changed-paths.sh" "$ROOT_DIR/scripts/github/skippable-paths.txt" \
  "$tmp/repo/scripts/github/"
cp "$ROOT_DIR/scripts/github/lib/scope-verdict.sh" "$tmp/repo/scripts/github/lib/"
printf '#!/usr/bin/env bash\necho "style check: $*"\n' >"$tmp/repo/scripts/style.sh"
# The stub records the first guard suite and stops the copied script there,
# before any install.
printf '#!/usr/bin/env bash\necho "guard suite: $*"\nexit 1\n' >"$tmp/repo/scripts/test.sh"
chmod +x "$tmp/repo/scripts/test.sh"

# ci_run <changed paths> — the copied ci.sh's stdout for that change set.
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

out="$(ci_run backend/src/apps/api.ts)" && code=0 || code=$?
if [ "$code" -ne 0 ] && printf '%s' "$out" | grep -q 'guard suite: deploy' &&
  ! printf '%s' "$out" | grep -q 'style check:'; then
  pass 'ci.sh runs the code gates on run'
else
  fail "ci.sh runs the code gates on run (exit $code, stdout: ${out:-<empty>})"
fi

if [ "$failures" -eq 0 ]; then
  echo 'ci scope: ok'
  exit 0
fi

echo "ci scope: $failures failure(s)" >&2
exit 1
