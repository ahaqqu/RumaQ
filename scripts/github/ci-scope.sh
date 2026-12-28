#!/usr/bin/env bash
# Decides whether a change set can reach any code gate in ci.sh: the offline
# guard suites, workspace installs, generators, unit suites, audits, build and
# smokes. Only docs, skills, Markdown and repository meta (LICENSE, .gitignore)
# skip them; the style check still runs because vp check formats Markdown and
# skill files too.
#
# Generated docs/API.md is never skipped: a hand edit must fail the drift check
# (the same rule reaches.sh api applies).
#
# --from-stdin takes the path list from stdin, which the offline guard test
# uses and a shell can use to check a hypothetical change set. Without it the
# list comes from changed-paths.sh, which carries the change-set resolution.
#
# The verdict protocol is lib/scope-verdict.sh: stdout "run|skip <why>",
# exit 0; an error prints no verdict and exits non-zero (audit M1).
set -uo pipefail

. "$(cd "$(dirname "$0")" && pwd)/lib/scope-verdict.sh"

scope_gate_main ci ci-scope \
  "change set is docs, skills, Markdown or repository meta only" \
  "a changed path can reach a code gate" "$@"
