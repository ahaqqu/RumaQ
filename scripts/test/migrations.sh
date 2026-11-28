#!/usr/bin/env bash
set -euo pipefail

# ============================================================
# migrations.sh — the append-only guard for server/migrations
# (Phase 2, #763: R4a; design §6)
# ============================================================
# Every changed path under server/migrations/ against the merge base must
# be an added file. A modified, deleted or renamed migration fails: an
# applied migration's bytes are pinned by the ledger's checksum, so editing
# history breaks the runner on the host. An unknown change set fails too —
# the guard cannot verify what it cannot see (fail safe, the same contract
# as scripts/github/changed-paths.sh). No migration changed: green.
#
# Resolution mirrors scripts/github/changed-paths.sh (one answer per
# change set; ci.sh exports CHANGED_PATHS, and an exported-but-empty value
# means "unknown"): PR base ref → PR base sha → local branch vs origin/main
# → main push, plus uncommitted work, --no-renames throughout.
# ============================================================

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT_DIR"

paths="$(bash "$ROOT_DIR/scripts/github/changed-paths.sh" || true)"
if [ -z "$paths" ]; then
  echo "FAIL  migrations: unknown change set — cannot verify append-only (fail safe)" >&2
  exit 1
fi

if ! grep -q '^server/migrations/' <<<"$paths"; then
  echo "  ok    no changed path under server/migrations/"
  exit 0
fi

base_ref=${GITHUB_BASE_REF:-}
base_sha=${PR_BASE_SHA:-}
branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "")

statuses=()
collect() {
  mapfile -t rows < <("$@" 2>/dev/null)
  statuses+=("${rows[@]}")
}

if [ -n "$base_ref" ]; then
  git fetch --quiet --no-tags origin "+refs/heads/$base_ref:refs/remotes/origin/$base_ref" 2>/dev/null || true
  if git rev-parse -q --verify "refs/remotes/origin/$base_ref" >/dev/null 2>&1; then
    collect git diff --no-renames --name-status "origin/$base_ref...HEAD" -- server/migrations
  fi
elif [ -n "$base_sha" ]; then
  if git fetch --quiet --no-tags --depth=1 origin "$base_sha" 2>/dev/null; then
    collect git diff --no-renames --name-status FETCH_HEAD HEAD -- server/migrations
  fi
elif [ "$branch" != "main" ] && git rev-parse --verify -q origin/main >/dev/null 2>&1; then
  collect git diff --no-renames --name-status origin/main...HEAD -- server/migrations
else
  collect git show --no-renames --pretty=format: --name-status HEAD -- server/migrations
fi
failures=0
# Diff rows are "STATUS\tpath" (tab-separated, single letter); a rename
# under --no-renames is a D row and an A row, so the moved-away side fails.
for row in "${statuses[@]}"; do
  [ -n "$row" ] || continue
  status="${row%%	*}"
  path="${row#*	}"
  if [ "$status" != "A" ]; then
    echo "FAIL  migrations: $path is '$status', not an added file — applied migrations never change (ahaqqu/RumaQ #784)" >&2
    failures=$((failures + 1))
  fi
done

# Uncommitted work counts too (changed-paths.sh:77-80). Porcelain rows are
# "XY path" (space-separated): X is the index status, Y the worktree's.
# A? (added, possibly with later worktree edits) and ?? (untracked) are new
# files; anything else has modified or deleted tracked history.
while IFS= read -r line; do
  [ -n "$line" ] || continue
  status="${line:0:2}"
  path="${line:3}"
  case "$status" in
    A? | '??') ;;
    *)
      echo "FAIL  migrations: $path is '$status', not an added file — applied migrations never change (ahaqqu/RumaQ #784)" >&2
      failures=$((failures + 1))
      ;;
  esac
done < <(git status --porcelain --no-renames -- server/migrations 2>/dev/null)

[ "$failures" -eq 0 ] || exit 1
echo "  ok    every changed path under server/migrations/ is an added file"
exit 0
