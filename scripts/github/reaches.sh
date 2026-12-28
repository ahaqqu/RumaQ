#!/usr/bin/env bash
# Decides whether the change set can reach a generated artifact or dependency
# audit, so CI and `scripts/check.sh` can skip work whose inputs did not change.
#
#   reaches.sh api-server   # server/openapi/{web-api,internal}.json
#   reaches.sh api-web      # web/src/lib/api-types.gen.ts
#   reaches.sh deps         # the root dependency tree (bun audit)
#   reaches.sh deps-server  # the server/ dependency tree (bun audit --cwd server)
#   reaches.sh deps-web     # the web/ dependency tree (bun audit --cwd web)
#
# Skips only when no changed path is an input of that target; an unavailable
# change set always runs (fail safe — a wasted second, never a missed drift).
# All v2 targets are allow-lists — root, server/, and web/ are standalone
# packages with their own lockfiles. --from-stdin reads the path list from
# stdin, which the offline guard uses.
#
# The verdict protocol is lib/scope-verdict.sh: stdout "run|skip <why>",
# exit 0; an error prints no verdict and exits non-zero (audit M1).
set -uo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root" || {
  echo "reaches: cannot enter the repository root" >&2
  exit 3
}

target=${1:-}
shift || true

blind=''

case "$target" in
  api-server)
    # The v2 OpenAPI documents are generated inside server/ through
    # scripts/docs.sh: nothing else feeds the generator.
    inputs='^(server/|scripts/docs\.sh$)'
    skippable='.'
    label='the v2 OpenAPI documents'
    ;;
  api-web)
    # The v2 web API types are generated inside web/ from
    # server/openapi/web-api.json: nothing else feeds the generator.
    inputs='^(server/openapi/web-api\.json$|web/src/lib/api-types\.gen\.ts$|web/package\.json$|web/bun\.lock$|scripts/docs\.sh$)'
    skippable='.'
    label='the v2 web API types'
    ;;
  deps)
    # Root is a standalone package (no workspaces); only root dependency inputs
    # can change its audit tree.
    inputs='^(bun\.lockb?|package\.json|\.npmrc|bunfig\.toml)$|^patches/'
    skippable=''
    label='the root dependency tree'
    ;;
  deps-server)
    # The server audit reads server/'s dependency inputs at any depth.
    inputs='^server/([^/]+/)*(package\.json|bun\.lockb?|\.npmrc|bunfig\.toml)$|^server/([^/]+/)*patches/'
    skippable=''
    label='the server dependency tree'
    ;;
  deps-web)
    # The web audit reads web/'s dependency inputs at any depth.
    inputs='^web/([^/]+/)*(package\.json|bun\.lockb?|\.npmrc|bunfig\.toml)$|^web/([^/]+/)*patches/'
    skippable=''
    label='the web dependency tree'
    ;;
  *)
    echo "usage: reaches.sh <api-server|api-web|deps|deps-server|deps-web> [--from-stdin]" >&2
    exit 2
    ;;
esac

case "${1:-}" in
  '') changed=$(bash "$root/scripts/github/changed-paths.sh") ;;
  --from-stdin) changed=$(cat) ;;
  *)
    echo "reaches: unknown argument $1 — usage: [--from-stdin]" >&2
    exit 2
    ;;
esac

paths=$(printf '%s\n' "$changed" | sed '/^[[:space:]]*$/d')

if [ -z "$paths" ]; then
  echo "run reach($target): no change set available — running (fail safe)"
  exit 0
fi

visible=$paths
[ -n "$blind" ] && visible=$(printf '%s\n' "$paths" | grep -vE "$blind" || true)
if printf '%s\n' "$visible" | grep -qE "$inputs"; then
  echo "run reach($target): a changed path can reach $label"
  exit 0
fi

if [ -n "$skippable" ] && printf '%s\n' "$paths" | grep -qvE "$skippable"; then
  echo "run reach($target): a changed path is outside the known skip set"
  exit 0
fi

echo "skip reach($target): change set cannot reach $label"
printf '%s\n' "$paths" | head -5 | sed 's/^/  /' >&2
exit 0
