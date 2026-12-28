#!/usr/bin/env bash
set -euo pipefail

# Offline guard for the generated-artifact reach rules
# (scripts/github/reaches.sh).
#
# All targets are standalone allow-lists:
#   - `api-server` regenerates server/openapi/{web-api,internal}.json
#   - `api-web` regenerates web/src/lib/api-types.gen.ts
#   - `deps`, `deps-server`, `deps-web` audit each standalone lockfile tree
#
# An unavailable/empty change set always runs (fail safe).
# Offline only: exercised through --from-stdin, no git, no network.

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
REACHES="$ROOT_DIR/scripts/github/reaches.sh"
failures=0

pass() { printf '  ok    %s\n' "$1"; }

fail() {
  printf '  FAIL  %s (ahaqqu/RumaQ artifact reach)\n' "$1" >&2
  failures=$((failures + 1))
}

expect() {
  local name=$1 target=$2 want=$3 out got
  shift 3
  if out="$(printf '%s\n' "$@" | bash "$REACHES" "$target" --from-stdin 2>/dev/null)"; then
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
  out="$(bash "$REACHES" "$@" 2>/dev/null </dev/null)" || code=$?
  if [ "$code" -ne 0 ] && [ -z "$out" ]; then
    pass "$name"
  else
    fail "$name (exit $code, stdout: ${out:-<empty>})"
  fi
}

# --- api-server ---
expect 'api-server: server source runs'      api-server run  server/src/entrypoints/openapi.ts
expect 'api-server: docs script runs'        api-server run  scripts/docs.sh
expect 'api-server: server manifest runs'    api-server run  server/package.json
expect 'api-server: web source skips'        api-server skip web/src/App.tsx
expect 'api-server: root manifest skips'     api-server skip package.json
expect 'api-server: docs skip'               api-server skip docs/FRONTEND_CONVENTIONS.md
expect 'api-server: unknown path skips'      api-server skip some/new/dir/file.xyz
expect 'api-server: empty set runs'          api-server run  ''

# --- api-web ---
expect 'api-web: web-api spec runs'          api-web run  server/openapi/web-api.json
expect 'api-web: internal spec skips'        api-web skip server/openapi/internal.json
expect 'api-web: server source skips'        api-web skip server/src/index.ts
expect 'api-web: generated types run'        api-web run  web/src/lib/api-types.gen.ts
expect 'api-web: web manifest runs'          api-web run  web/package.json
expect 'api-web: web lockfile runs'          api-web run  web/bun.lock
expect 'api-web: docs script runs'           api-web run  scripts/docs.sh
expect 'api-web: web source skips'           api-web skip web/src/App.tsx
expect 'api-web: root manifest skips'        api-web skip package.json
expect 'api-web: unknown path skips'         api-web skip some/new/dir/file.xyz
expect 'api-web: empty set runs'             api-web run  ''

# --- deps (root) ---
expect 'deps: root lockfile runs'            deps run  bun.lock
expect 'deps: root binary lockfile runs'     deps run  bun.lockb
expect 'deps: root manifest runs'            deps run  package.json
expect 'deps: root npmrc runs'               deps run  .npmrc
expect 'deps: root bunfig runs'              deps run  bunfig.toml
expect 'deps: root patch runs'               deps run  patches/x.patch
expect 'deps: docs skip'                     deps skip docs/ARCHITECTURE.md
expect 'deps: server lockfile skips'         deps skip server/bun.lock
expect 'deps: server manifest skips'         deps skip server/package.json
expect 'deps: web lockfile skips'            deps skip web/bun.lock
expect 'deps: web manifest skips'            deps skip web/package.json
expect 'deps: empty set runs'                deps run  ''

# --- deps-server ---
expect 'deps-server: server lockfile runs'   deps-server run  server/bun.lock
expect 'deps-server: server manifest runs'   deps-server run  server/package.json
expect 'deps-server: nested manifest runs'   deps-server run  server/foo/package.json
expect 'deps-server: npmrc runs'             deps-server run  server/.npmrc
expect 'deps-server: binary lockfile runs'   deps-server run  server/bun.lockb
expect 'deps-server: patch runs'             deps-server run  server/patches/x.patch
expect 'deps-server: bunfig runs'            deps-server run  server/bunfig.toml
expect 'deps-server: server source skips'    deps-server skip server/src/index.ts
expect 'deps-server: web lockfile skips'     deps-server skip web/bun.lock
expect 'deps-server: root lockfile skips'    deps-server skip bun.lock
expect 'deps-server: root manifest skips'    deps-server skip package.json
expect 'deps-server: empty set runs'         deps-server run  ''

# --- deps-web ---
expect 'deps-web: web lockfile runs'         deps-web run  web/bun.lock
expect 'deps-web: web manifest runs'         deps-web run  web/package.json
expect 'deps-web: nested manifest runs'      deps-web run  web/foo/package.json
expect 'deps-web: npmrc runs'                deps-web run  web/.npmrc
expect 'deps-web: binary lockfile runs'      deps-web run  web/bun.lockb
expect 'deps-web: patch runs'                deps-web run  web/patches/x.patch
expect 'deps-web: bunfig runs'               deps-web run  web/bunfig.toml
expect 'deps-web: web source skips'          deps-web skip web/src/App.tsx
expect 'deps-web: server lockfile skips'     deps-web skip server/bun.lock
expect 'deps-web: root lockfile skips'       deps-web skip bun.lock
expect 'deps-web: root manifest skips'       deps-web skip package.json
expect 'deps-web: empty set runs'            deps-web run  ''

# --- the verdict protocol itself (audit M1) ---
expect_error 'removed api target errors' api
expect_error 'bad target errors' bad-target
expect_error 'bad flag errors'   api-server --bogus

if [ "$failures" -eq 0 ]; then
  echo 'artifact reach: ok'
  exit 0
fi

echo "artifact reach: $failures failure(s)" >&2
exit 1
