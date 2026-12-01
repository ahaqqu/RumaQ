#!/usr/bin/env bash
set -euo pipefail

# ============================================================
# needs-deploy.sh — decide whether a production deploy is needed
# ============================================================
# Used by CI (.github/workflows/deploy.yml) to skip a deploy when a push to
# main only touches files the Worker cannot care about.
#
# Usage:
#   needs-deploy.sh <base_ref> <head_ref>
#
# Anything outside NO_DEPLOY_PATHSPECS (docs, workflows, server/, web/, ...)
# deploys the Worker. server/ and web/ are the v2 packages: a server/**-only
# or web/**-only push never deploys v1; a mixed push (beside anything else)
# still does.
# The scraper box is deployed by the private RumaQ-pipeline repo.
#
# Prints "true" or "false".
# ============================================================

BASE=${1:?base ref required}
HEAD=${2:?head ref required}

# A zero base ref means the previous head of main is unknown
# (new branch or force push) — deploy to be safe.
if [[ $BASE =~ ^0+$ ]]; then
  echo "true"
  exit 0
fi

NO_DEPLOY_PATHSPECS=(
  ':!*.md'
  ':!docs'
  ':!.agents'
  ':!.github'
  ':!LICENSE'
  ':!.gitignore'
  ':!.gitattributes'
  ':!server'
  ':!web'
)
# --no-renames: a moved file counts as both its old and its new path. A move
# out of a deploying path deploys either way — the ':!server' and ':!web'
# pathspecs above exclude the destination and break the rename pair — but the
# flag keeps both paths visible to this gate.
changed=$(git diff --no-renames --name-only "$BASE" "$HEAD" -- . "${NO_DEPLOY_PATHSPECS[@]}")

if [[ -n $changed ]]; then
  echo "true"
else
  echo "false"
fi
