#!/usr/bin/env bash
set -euo pipefail

# Offline guard for the unit-test scope rules (`server` and `web`).
#
# The `server` suite runs `bun test` from `server/`: `server/`, `scripts/`,
# root manifests and unknown paths run it; docs, skills, Markdown, `web/`, and
# legacy v1 directories skip it, and repo meta (`LICENSE`, `.gitignore`) skips
# it exactly as `ci-scope.sh` does.
#
# The `web` suite (and CI's `web-qa` e2e job) runs on `web/`,
# `server/openapi/web-api.json`, and the server CSP/SSR paths imported by
# `web/e2e/ssr-csp-server.ts`; the rest of `server/` skips it.
#
# Offline only: the rule is exercised through --from-stdin, no git, no network.

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
SCOPE="$ROOT_DIR/scripts/github/unit-test-scope.sh"
failures=0

pass() { printf '  ok    %s\n' "$1"; }

fail() {
  printf '  FAIL  %s (ahaqqu/RumaQ unit-test-scope)\n' "$1" >&2
  failures=$((failures + 1))
}

expect() {
  local suite=$1 name=$2 want=$3 out got
  shift 3
  if out="$(printf '%s\n' "$@" | bash "$SCOPE" "$suite" --from-stdin 2>/dev/null)"; then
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

# --- server suite (v2) ---
expect server 'server source runs'         run  server/src/index.ts
expect server 'server lockfile runs'       run  server/bun.lock
expect server 'test runner runs'           run  scripts/test/unit.sh
expect server 'workflow runs'              run  .github/workflows/ci.yml
expect server 'root manifest runs'         run  package.json
expect server 'unknown path runs'          run  some/new/dir/file.xyz
expect server 'docs page skips'            skip docs/ARCHITECTURE.md
expect server 'skill skips'                skip .agents/skills/code-audit/SKILL.md
expect server 'automation skips'           skip automation/docker-compose.yml
expect server 'root markdown skips'        skip README.md
expect server 'license skips'              skip LICENSE
expect server 'gitignore skips'            skip .gitignore
expect server 'backend source skips'       skip backend/src/apps/api.ts
expect server 'frontend source skips'      skip frontend/src/App.tsx
expect server 'contract source skips'      skip contract/src/index.ts
expect server 'codegen tool skips'         skip tools/codegen/src/main.ts
expect server 'web source skips'           skip web/src/App.tsx
expect server 'android manifest skips'     skip android/app/src/main/AndroidManifest.xml
expect server 'android gradle skips'       skip android/app/build.gradle.kts
expect server 'web beside server runs'     run  web/src/App.tsx server/src/index.ts
expect server 'android beside server runs' run  android/app/build.gradle.kts server/src/index.ts
expect server 'android build script runs'  run  scripts/build-android.sh
expect server 'docs beside server runs'    run  docs/ARCHITECTURE.md server/src/index.ts
expect server 'empty set runs'             run  ''

# --- web suite (v2) ---
expect web 'web source runs'               run  web/src/App.tsx
expect web 'web lockfile runs'             run  web/bun.lock
expect web 'web-api spec runs'             run  server/openapi/web-api.json
expect web 'server CSP HTTP source runs'   run  server/src/platform/http/index.ts
expect web 'server CSP test runs'          run  server/src/platform/http/index.test.ts
expect web 'server crypto source runs'     run  server/src/platform/crypto/index.ts
expect web 'server log source runs'        run  server/src/platform/log/index.ts
expect web 'server publication source runs' run server/src/core/publication/public-helpers.ts
expect web 'server public SSR source runs' run  server/src/modules/public/web.ts
expect web 'server public SSR static assets runs' run server/src/modules/public/static-assets.ts
expect web 'server public SSR state runs' run   server/src/modules/public/web-ssr-state.ts
expect web 'server public SSR shell runs' run   server/src/modules/public/web-shell.ts
expect web 'server public SSR titles runs' run  server/src/modules/public/web-titles.ts
expect web 'server SSR transitive core runs' run server/src/core/runs/service.ts
expect web 'server SSR transitive contract runs' run server/src/contract/offers.ts
expect web 'server SSR transitive domain runs' run server/src/domain/extraction-validator.ts
expect web 'server SSR transitive db runs' run  server/src/platform/db/index.ts
expect web 'server storage port runs'      run  server/src/platform/storage/port.ts
expect web 'server storage impl skips'     skip server/src/platform/storage/r2.ts
expect web 'server admin module skips'     skip server/src/modules/admin/helpers.ts
expect web 'test runner runs'              run  scripts/test/unit.sh
expect web 'workflow runs'                 run  .github/workflows/ci.yml
expect web 'root manifest runs'            run  package.json
expect web 'unknown path runs'             run  some/new/dir/file.xyz
expect web 'docs page skips'               skip docs/ARCHITECTURE.md
expect web 'skill skips'                   skip .agents/skills/code-audit/SKILL.md
expect web 'automation skips'              skip automation/docker-compose.yml
expect web 'root markdown skips'           skip README.md
expect web 'license skips'                 skip LICENSE
expect web 'gitignore skips'               skip .gitignore
expect web 'backend source skips'          skip backend/src/apps/api.ts
expect web 'frontend source skips'         skip frontend/src/App.tsx
expect web 'contract source skips'         skip contract/src/index.ts
expect web 'codegen tool skips'            skip tools/codegen/src/main.ts
expect web 'server source skips'           skip server/src/index.ts
expect web 'internal spec skips'           skip server/openapi/internal.json
expect web 'android manifest skips'        skip android/app/src/main/AndroidManifest.xml
expect web 'android gradle skips'          skip android/app/build.gradle.kts
expect web 'docs beside web runs'          run  docs/ARCHITECTURE.md web/src/App.tsx
expect web 'android beside web runs'       run  android/app/build.gradle.kts web/src/App.tsx
expect web 'android build script runs'     run  scripts/build-android.sh
expect web 'server beside web-api spec runs' \
  run server/src/index.ts server/openapi/web-api.json
expect web 'empty set runs'                run  ''

# --- the verdict protocol itself (audit M1) ---
expect_error 'removed frontend suite errors' frontend
expect_error 'removed backend suite errors'  backend
expect_error 'bad suite errors'              bad-suite
expect_error 'bad flag errors'               server --bogus

# expect_error against an unreadable skippable table: the gate must fail,
# never fall back to a silent run.
skippable_table="$ROOT_DIR/scripts/github/skippable-paths.txt"
mv "$skippable_table" "$skippable_table.offline-guard"
out=''
code=0
out="$(printf 'server/src/index.ts\n' | bash "$SCOPE" server --from-stdin 2>/dev/null)" || code=$?
mv "$skippable_table.offline-guard" "$skippable_table"
if [ "$code" -ne 0 ] && [ -z "$out" ]; then
  pass 'unreadable table errors'
else
  fail "unreadable table errors (exit $code, stdout: ${out:-<empty>})"
fi

if [ "$failures" -eq 0 ]; then
  echo 'unit-test-scope: ok'
  exit 0
fi

echo "unit-test-scope: $failures failure(s)" >&2
exit 1
