#!/usr/bin/env bash
# Decides whether the change set can reach a generated artifact, so CI and
# `scripts/check.sh` can skip a regeneration that cannot have drifted.
#
#   reaches.sh api          # docs/API.md + the typed client (v1)
#   reaches.sh api-server   # server/openapi/{web-api,internal}.json (v2)
#   reaches.sh api-web      # web/src/lib/api-types.gen.ts (v2)
#   reaches.sh deps         # the root dependency tree (bun audit)
#   reaches.sh deps-server  # the server/ dependency tree (bun audit --cwd server)
#   reaches.sh deps-web     # the web/ dependency tree (bun audit --cwd web)
#
# Skips only when no changed path is an input of that generator; an unavailable
# change set always runs (fail safe — a wasted second, never a missed drift).
# The v1 targets (api, deps) also run for a path outside their known
# workspaces: an unknown workspace can feed v1, so api runs for anything
# outside its skip set, and deps for a dependency input at the root or any
# package.json wherever it lives. The v2 targets (api-server, api-web,
# deps-server, deps-web) are allow-lists — server/ and web/ are standalone
# packages — so for them nothing outside their inputs runs. --from-stdin reads
# the path list from stdin, which the offline guard uses.
#
# The verdict protocol is lib/scope-verdict.sh: stdout "run|skip <why>",
# exit 0; an error prints no verdict and exits non-zero (audit M1). The policy
# stays inline: this gate triggers on positive generator inputs, not on a
# skip set, so the skippable-paths.txt table does not shape it.
set -uo pipefail

root="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$root" || {
  echo "reaches: cannot enter the repository root" >&2
  exit 3
}

target=${1:-}
shift || true

# blind — the paths this target does not see: they are left out of the paths
# tested against `inputs` (the skip-set test still reads every path). The v1
# targets are blind to server/ and web/, the v2 packages: they cannot reach a
# v1 artifact, and their manifests and lockfiles belong to api-server, api-web,
# deps-server and deps-web.
blind=''

case "$target" in
  api)
    # Paths the generator reads: backend routes, the contract, the codegen
    # tool, their manifests, and the generated file itself (a hand edit must
    # fail the drift check, not skip it).
    inputs='^(backend/|contract/|tools/codegen/|docs/API\.md$|scripts/docs\.sh$|.*package\.json$|bun\.lock$|\.npmrc$)'
    # Workspaces that cannot feed the generator. Anything outside them
    # (backend/, contract/, tools/, a new top-level directory) runs — except
    # server/ and web/, the v2 packages: they cannot reach a v1 artifact.
    skippable='^(frontend/|docs/|automation/|\.agents/|\.github/|scripts/|server/|web/|.*\.md$|LICENSE$|\.gitignore$|\.gitattributes$)'
    label='the API docs or the typed client'
    blind='^(server|web)/'
    ;;
  api-server)
    # The v2 OpenAPI documents are generated inside server/ through
    # scripts/docs.sh (wired in R2): nothing else feeds the generator, so
    # everything that is not an input is skippable and the inputs alone decide.
    # An unavailable change set still runs (fail safe, below).
    inputs='^(server/|scripts/docs\.sh$)'
    skippable='.'
    label='the v2 OpenAPI documents'
    ;;
  api-web)
    # The v2 web API types are generated inside web/ from
    # server/openapi/web-api.json: nothing else feeds the generator, so
    # everything that is not an input is skippable and the inputs alone decide.
    inputs='^(server/openapi/web-api\.json$|web/src/lib/api-types\.gen\.ts$|web/package\.json$|web/bun\.lock$)'
    skippable='.'
    label='the v2 web API types'
    ;;
  deps)
    # Blind to server/ and web/ like `api`: their manifests and lockfiles
    # belong to deps-server and deps-web.
    inputs='^(bun\.lock$|.*package\.json$|\.npmrc$|patches/)'
    skippable=''
    label='the dependency tree'
    blind='^(server|web)/'
    ;;
  deps-server)
    # The v2 audit reads server/'s dependency inputs at any depth: a manifest,
    # a lockfile (bun.lock or bun.lockb), a .npmrc, a bunfig.toml, or a patch.
    # Nothing else under server/ can change it.
    inputs='^server/([^/]+/)*(package\.json|bun\.lockb?|\.npmrc|bunfig\.toml)$|^server/([^/]+/)*patches/'
    skippable=''
    label='the v2 dependency tree'
    ;;
  deps-web)
    # The v2 web audit reads web/'s dependency inputs at any depth: a manifest,
    # a lockfile (bun.lock or bun.lockb), a .npmrc, a bunfig.toml, or a patch.
    # Nothing else under web/ can change it.
    inputs='^web/([^/]+/)*(package\.json|bun\.lockb?|\.npmrc|bunfig\.toml)$|^web/([^/]+/)*patches/'
    skippable=''
    label='the v2 web dependency tree'
    ;;
  *)
    echo "usage: reaches.sh <api|api-server|api-web|deps|deps-server|deps-web> [--from-stdin]" >&2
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

# A blind path is never an input; the skip-set test below still reads every
# path.
visible=$paths
[ -n "$blind" ] && visible=$(printf '%s\n' "$paths" | grep -vE "$blind" || true)
if printf '%s\n' "$visible" | grep -qE "$inputs"; then
  echo "run reach($target): a changed path can reach $label"
  exit 0
fi

# Outside the known non-feeding workspaces is treated as an input: fail safe.
if [ -n "$skippable" ] && printf '%s\n' "$paths" | grep -qvE "$skippable"; then
  echo "run reach($target): a changed path is outside the known skip set"
  exit 0
fi

echo "skip reach($target): change set cannot reach $label"
printf '%s\n' "$paths" | head -5 | sed 's/^/  /' >&2
exit 0
