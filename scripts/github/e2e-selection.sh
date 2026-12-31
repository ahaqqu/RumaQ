#!/usr/bin/env bash
# The one consumer of e2e-scope.sh's verdict/spec protocol.
#
# e2e-scope.sh answers run|skip on line 1 and, for run, prints the selected
# specs on the following lines. The PR workflow's web-qa step and the local
# `./scripts/test.sh e2e` wrapper must read it identically, so both use this
# helper: the wrapper sources e2e_selection_parse, while the workflow runs
# this script with --github-output to write the step outputs.
#
# Usage: e2e-selection.sh --github-output
#
# e2e_selection_parse <e2e-scope-output>
#   sets E2E_SELECTION_VERDICT (run|skip), E2E_SELECTION_REASON,
#   E2E_SELECTION_SPECS (space-separated specs for run, empty for skip) and,
#   on failure, E2E_SELECTION_ERROR; returns 1 on a missing/unknown verdict or
#   a run with no specs.

# e2e_selection_parse
e2e_selection_parse() {
  local out=$1 first word rest specs
  E2E_SELECTION_VERDICT=''
  E2E_SELECTION_REASON=''
  E2E_SELECTION_SPECS=''
  E2E_SELECTION_ERROR=''

  first=${out%%$'\n'*}
  word=${first%%[[:space:]]*}
  rest=${first#"$word"}
  rest=${rest#"${rest%%[![:space:]]*}"}
  E2E_SELECTION_REASON=$rest

  case "$word" in
    run)
      specs=$(printf '%s\n' "$out" | tail -n +2 | awk 'NF { printf "%s%s", sep, $0; sep=" " }')
      if [ -z "$specs" ]; then
        E2E_SELECTION_ERROR='selected no specs'
        return 1
      fi
      E2E_SELECTION_VERDICT=run
      E2E_SELECTION_SPECS=$specs
      ;;
    skip)
      E2E_SELECTION_VERDICT=skip
      ;;
    *)
      E2E_SELECTION_ERROR='printed no verdict'
      return 1
      ;;
  esac
}

# e2e_selection_main --github-output
e2e_selection_main() {
  local flag=${1:-} dir out
  if [ "$#" -ne 1 ] || [ "$flag" != --github-output ]; then
    echo 'usage: e2e-selection.sh --github-output' >&2
    return 2
  fi
  if [ -z "${GITHUB_OUTPUT:-}" ]; then
    echo 'e2e-selection: GITHUB_OUTPUT is not set' >&2
    return 2
  fi
  dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

  out="$(bash "$dir/e2e-scope.sh")" || {
    echo 'e2e-scope gate errored' >&2
    return 1
  }
  printf 'e2e-scope: %s\n' "$out"
  if ! e2e_selection_parse "$out"; then
    printf 'e2e-scope %s: %s\n' "$E2E_SELECTION_ERROR" "$out" >&2
    return 1
  fi

  case "$E2E_SELECTION_VERDICT" in
    run)
      {
        printf 'run=true\n'
        printf 'specs=%s\n' "$E2E_SELECTION_SPECS"
      } >>"$GITHUB_OUTPUT"
      ;;
    skip)
      printf 'run=false\n' >>"$GITHUB_OUTPUT"
      echo 'e2e: skipped for this change set'
      ;;
  esac
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  set -euo pipefail
  e2e_selection_main "$@"
fi
