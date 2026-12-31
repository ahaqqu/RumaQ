#!/usr/bin/env bash
# Selects the per-PR e2e spec files for a change set (CI web-qa job).
#
# Usage: e2e-scope.sh [--from-stdin]
#
# The spec -> cover table is scripts/github/e2e-spec-map.txt (see its header
# for the contract). For each changed path:
#   - web/src unit tests (*.test.ts[x]) and the i18n locale JSON files are
#     skipped (units + the e2e copy() helper cover them);
#   - a changed PR-lane spec file selects itself;
#   - a changed web/e2e/ spec file that is not a PR-lane row is skipped
#     (nightly-only);
#   - otherwise every spec whose cover equals or prefixes the path is
#     selected; a changed web path matching NO cover selects the FULL PR lane
#     (fail safe — an unknown path must widen the run, never narrow it);
#   - a path outside web/ asks the web-qa gate's own table
#     (scripts/github/skippable-paths.txt, target unit/web — the rows
#     unit-test-scope.sh uses to run this job at all): one that cannot reach
#     the gate is skipped; one that can (the server CSP/SSR paths imported by
#     web/e2e/ssr-csp-server.ts, scripts/, root manifests, unknown paths)
#     selects the FULL PR lane, because no cover can describe what it touches.
# No change set at all also selects the full PR lane.
#
# Output protocol (extends lib/scope-verdict.sh's run|skip word):
#   stdout line 1:  "run e2e-specs: <why>" | "skip e2e-specs: <why>"
#   stdout 2+:      for run, the selected specs under web/, one per line
#                   ("e2e/<spec-file>"), sorted
#   exit 0 with a verdict; non-zero with no verdict on bad usage or a broken
#   map (caller must fail the job, never read it as a skip).
set -uo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
MAP="$ROOT_DIR/scripts/github/e2e-spec-map.txt"
# Not CHANGED_PATHS: that name is the exported change-set input contract
# changed-paths.sh reads. Assigning to an exported variable here would make
# the child print this script path as the change set.
CHANGED_PATHS_SCRIPT="$ROOT_DIR/scripts/github/changed-paths.sh"

# scope_gate_cannot_reach <target> <path> (and the SCOPE_TABLE it reads) is
# the one skippable-path table every other scope gate consults.
. "$ROOT_DIR/scripts/github/lib/scope-verdict.sh"

if [ "${1:-}" = "--from-stdin" ] && [ $# -eq 1 ]; then
  changed="$(cat)"
elif [ $# -eq 0 ]; then
  changed="$(bash "$CHANGED_PATHS_SCRIPT")" || exit 2
else
  echo "e2e-scope: usage: e2e-scope.sh [--from-stdin]" >&2
  exit 2
fi

if [ ! -r "$MAP" ]; then
  echo "e2e-scope: spec map is missing or unreadable: $MAP" >&2
  exit 3
fi
if [ ! -r "$SCOPE_TABLE" ]; then
  echo "e2e-scope: skippable-path table is missing or unreadable: $SCOPE_TABLE" >&2
  exit 3
fi

specs=()
declare -A covers=()
while IFS= read -r line || [ -n "$line" ]; do
  line="${line#"${line%%[![:space:]]*}"}"
  case "$line" in '' | '#'*) continue ;; esac
  # shellcheck disable=SC2206
  parts=($line)
  spec="${parts[0]}"
  if [ -z "$spec" ] || [ "${#parts[@]}" -lt 2 ]; then
    echo "e2e-scope: malformed spec map row (need <spec> <cover>...): $line" >&2
    exit 3
  fi
  if [ ! -f "$ROOT_DIR/web/e2e/$spec" ]; then
    echo "e2e-scope: spec map lists a missing spec: $spec" >&2
    exit 3
  fi
  if [ -n "${covers[$spec]+x}" ]; then
    echo "e2e-scope: spec map lists a duplicate spec: $spec" >&2
    exit 3
  fi
  specs+=("$spec")
  covers[$spec]="${parts[*]:1}"
done <"$MAP"

if [ "${#specs[@]}" -eq 0 ]; then
  echo "e2e-scope: spec map is empty: $MAP" >&2
  exit 3
fi

declare -A selected=()
full=false
why_full=""

if [ -z "$(printf '%s' "$changed" | tr -d '[:space:]')" ]; then
  full=true
  why_full="no change set available"
else
  while IFS= read -r path; do
    [ -z "$path" ] && continue
    case "$path" in
      web/*) ;;
      *)
        # Outside web/ only the web gate's table can say whether this job was
        # even meant to run for the path. Whatever reaches the job and has no
        # cover widens to the full lane (fail safe).
        if scope_gate_cannot_reach "unit/web" "$path"; then
          continue
        fi
        full=true
        why_full="changed path $path reaches web-qa outside web/"
        break
        ;;
    esac
    case "$path" in
      web/src/*.test.ts | web/src/*.test.tsx) continue ;;
      web/src/i18n/locales/*.json) continue ;;
      web/e2e/*.spec.ts)
        name="${path#web/e2e/}"
        if [ -n "${covers[$name]+x}" ]; then
          selected[$name]=1
        fi
        continue
        ;;
    esac

    matched=false
    for spec in "${specs[@]}"; do
      for cover in ${covers[$spec]}; do
        case "$path" in
          "web/$cover" | "web/$cover/"*)
            selected[$spec]=1
            matched=true
            ;;
        esac
      done
    done
    if ! $matched; then
      full=true
      why_full="changed path $path reaches no cover"
      break
    fi
  done <<EOF
$changed
EOF
fi

if $full; then
  printf 'run e2e-specs: %s — running the full PR lane\n' "$why_full"
  printf '%s\n' "${specs[@]}" | sort | while IFS= read -r spec; do printf 'e2e/%s\n' "$spec"; done
  exit 0
fi

if [ "${#selected[@]}" -eq 0 ]; then
  printf 'skip e2e-specs: the change set cannot reach the PR e2e lane\n'
  exit 0
fi

printf 'run e2e-specs: changed paths select %d spec(s)\n' "${#selected[@]}"
printf '%s\n' "${!selected[@]}" | sort | while IFS= read -r spec; do printf 'e2e/%s\n' "$spec"; done
