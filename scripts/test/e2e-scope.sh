#!/usr/bin/env bash
set -euo pipefail

# Offline guard for the PR-lane e2e spec selection (scripts/github/e2e-scope.sh
# + scripts/github/e2e-spec-map.txt).
#
# Contract: a changed web path selects the specs whose cover it matches; a
# changed web path matching no cover selects the FULL PR lane (fail safe);
# web/src unit tests and i18n locale JSON files select nothing; a nightly-only
# spec file selects nothing; a PR-lane spec file selects itself; a path
# outside web/ selects nothing when the web gate's skippable-paths table says
# it cannot reach web-qa, and the FULL lane when it can (server CSP/SSR
# paths, scripts/, root manifests); an empty/unknown change set selects the
# FULL lane. A broken map or table exits non-zero with no verdict.
#
# Offline only: exercised through --from-stdin, no git, no network.

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
SCOPE="$ROOT_DIR/scripts/github/e2e-scope.sh"
MAP="$ROOT_DIR/scripts/github/e2e-spec-map.txt"
TABLE="$ROOT_DIR/scripts/github/skippable-paths.txt"
failures=0

pass() { printf '  ok    %s\n' "$1"; }

fail() {
  printf '  FAIL  %s (ahaqqu/RumaQ e2e-scope)\n' "$1" >&2
  failures=$((failures + 1))
}

# expect_selection <name> <want-verdict> <want-specs-csv|-> <path>...
# want-specs-csv: comma-joined "e2e/<name>.spec.ts" paths in stdout order, or
# "-" when the verdict must be skip (no list follows).
expect_selection() {
  local name=$1 want_verdict=$2 want_specs=$3
  shift 3
  local out verdict got want_norm=$want_specs
  [ "$want_norm" = '-' ] && want_norm=''
  if out="$(printf '%s\n' "$@" | bash "$SCOPE" --from-stdin 2>/dev/null)"; then
    verdict=${out%%[[:space:]]*}
    got=$(printf '%s\n' "$out" | tail -n +2 | paste -sd, -)
  else
    verdict=error
    got=''
  fi
  if [ "$verdict" = "$want_verdict" ] && [ "$got" = "$want_norm" ]; then
    pass "$name"
  else
    fail "$name (want $want_verdict $want_specs, got $verdict $got)"
  fi
}

# expect_error <name> [extra-arg...] — stdin carries a change set that would
# otherwise select a spec; the gate must exit non-zero and print no verdict.
expect_error() {
  local name=$1 out code=0
  shift
  out="$(printf 'web/src/features/shopping/ShoppingPage.tsx\n' |
    bash "$SCOPE" --from-stdin "$@" 2>/dev/null)" || code=$?
  if [ "$code" -ne 0 ] && [ -z "$out" ]; then
    pass "$name"
  else
    fail "$name (exit $code, stdout: ${out:-<empty>})"
  fi
}

full_specs() {
  grep -vE '^[[:space:]]*(#|$)' "$MAP" | awk '{print "e2e/"$1}' | sort | paste -sd, -
}

FULL="$(full_specs)"

# --- fail-safe widening ---
expect_selection 'unknown web path runs full lane'   run "$FULL" web/src/lib/query-params.ts
expect_selection 'e2e helpers run full lane'         run "$FULL" web/e2e/helpers.ts
expect_selection 'playwright config runs full lane'  run "$FULL" web/playwright.config.ts
expect_selection 'empty change set runs full lane'   run "$FULL" ''
expect_selection 'unknown web root file runs full lane' run "$FULL" web/package.json

# Non-web paths the web gate runs on (skippable-paths.txt, unit/web run rows
# and unmatched paths): no cover can describe them, so they widen.
expect_selection 'server CSP HTTP source runs full lane' run "$FULL" server/src/platform/http/index.ts
expect_selection 'server public SSR source runs full lane' run "$FULL" server/src/modules/public/web.ts
expect_selection 'web-api spec runs full lane'           run "$FULL" server/openapi/web-api.json
expect_selection 'test runner script runs full lane'     run "$FULL" scripts/test/unit.sh
expect_selection 'root manifest runs full lane'          run "$FULL" package.json
expect_selection 'docs beside SSR source run full lane'  run "$FULL" docs/QA.md server/src/modules/public/web.ts

# --- narrow selection ---
expect_selection 'shopping feature selects shopping specs' run \
  'e2e/a1-shopping-list-flows.spec.ts,e2e/fixtures-17.spec.ts' \
  web/src/features/shopping/ShoppingItemRow.tsx
expect_selection 'catalog feature selects catalog specs' run \
  'e2e/campaign-page-url.spec.ts,e2e/card-mode-compact.spec.ts,e2e/fixtures-17.spec.ts,e2e/product-back-nav.spec.ts,e2e/product-proof-link.spec.ts,e2e/product-share.spec.ts,e2e/product-sticky-bar.spec.ts,e2e/promos-date-range.spec.ts,e2e/promos-zero-result.spec.ts,e2e/pwa-install-hint.spec.ts,e2e/pwa-offline-snapshot.spec.ts,e2e/route-state.spec.ts,e2e/ssr-hydration.spec.ts' \
  web/src/features/catalog/PromosPage.tsx
expect_selection 'pwa-install lib selects the install spec only' run \
  'e2e/pwa-install-hint.spec.ts' \
  web/src/lib/pwa-install.ts
expect_selection 'pantry queries select the pantry spec' run \
  'e2e/pantry-gate-c6.spec.ts' \
  web/src/lib/pantry-queries.ts
expect_selection 'pr-lane spec selects itself' run \
  'e2e/fixtures-17.spec.ts' \
  web/e2e/fixtures-17.spec.ts
expect_selection 'union across features' run \
  'e2e/a1-shopping-list-flows.spec.ts,e2e/fixtures-17.spec.ts,e2e/pwa-install-hint.spec.ts,e2e/pwa-offline-snapshot.spec.ts,e2e/pwa-privacy-offline.spec.ts' \
  web/src/features/shopping/ShoppingPage.tsx web/src/features/pwa/InstallPrompt.tsx

# --- skipped change classes ---
expect_selection 'nightly-only spec selects nothing' skip - web/e2e/a1-home.spec.ts
expect_selection 'web unit test selects nothing'     skip - web/src/features/shopping/ShoppingItemRow.test.tsx
expect_selection 'locale JSON selects nothing'       skip - web/src/i18n/locales/id.json
# Paths the web gate's table says cannot reach web-qa (unit/web skip rows).
expect_selection 'docs select nothing'               skip - docs/TEST_STRATEGY.md
expect_selection 'server code selects nothing'       skip - server/src/index.ts
expect_selection 'root markdown selects nothing'     skip - README.md
expect_selection 'license selects nothing'           skip - LICENSE
expect_selection 'gitignore selects nothing'         skip - .gitignore
expect_selection 'android manifest selects nothing'  skip - android/app/src/main/AndroidManifest.xml
expect_selection 'mixed docs + locale JSON skip'     skip - docs/QA.md web/src/i18n/locales/en.json
expect_selection 'docs beside server code skip'      skip - docs/QA.md server/src/index.ts

# A caller may resolve the change set once and export CHANGED_PATHS (ci.sh,
# affected.sh); the gate must read that contract, never shadow it with its own
# script path (a shadow makes docs look like a full-lane code change).
code=0
out="$(CHANGED_PATHS='docs/QA.md' bash "$SCOPE" 2>/dev/null)" || code=$?
if [ "$code" -eq 0 ] && [ "${out%%[[:space:]]*}" = skip ]; then
  pass 'exported CHANGED_PATHS skips docs'
else
  fail "exported CHANGED_PATHS skips docs (exit $code, stdout: ${out:-<empty>})"
fi

# --- errors: non-zero exit and no verdict, so the caller fails the job ---
code=0
out="$(bash "$SCOPE" --bogus 2>/dev/null </dev/null)" || code=$?
if [ "$code" -ne 0 ] && [ -z "$out" ]; then
  pass 'bad argument errors'
else
  fail "bad argument errors (exit $code, stdout: ${out:-<empty>})"
fi
expect_error 'extra argument errors' --bogus

# An unreadable skippable table must fail the gate, never fall back to a skip
# or a run: the gate cannot decide without the table.
mv "$TABLE" "$TABLE.offline-guard"
trap 'mv "$TABLE.offline-guard" "$TABLE"' EXIT
code=0
out="$(printf 'docs/QA.md\n' | bash "$SCOPE" --from-stdin 2>/dev/null)" || code=$?
mv "$TABLE.offline-guard" "$TABLE"
trap - EXIT
if [ "$code" -ne 0 ] && [ -z "$out" ]; then
  pass 'unreadable skippable table errors'
else
  fail "unreadable skippable table errors (exit $code, stdout: ${out:-<empty>})"
fi

# A broken spec map (missing spec, malformed row, duplicate, empty, absent)
# holds the same contract: no verdict, non-zero exit. The map is restored by
# the EXIT trap even if a case aborts the script.
map_backup="$MAP.offline-guard"
cp "$MAP" "$map_backup"
trap 'cp "$map_backup" "$MAP"; rm -f "$map_backup"' EXIT

{ cat "$map_backup"; printf 'ghost.spec.ts src/foo\n'; } >"$MAP"
expect_error 'map row with a missing spec errors'
{ cat "$map_backup"; printf 'only-a-spec-name\n'; } >"$MAP"
expect_error 'malformed map row errors'
{ cat "$map_backup"; grep -vE '^[[:space:]]*(#|$)' "$map_backup" | head -1; } >"$MAP"
expect_error 'duplicate spec row errors'
printf '# nothing here\n' >"$MAP"
expect_error 'empty map errors'
rm "$MAP"
expect_error 'missing map errors'

cp "$map_backup" "$MAP"
rm -f "$map_backup"
trap - EXIT

# --- map integrity ---
if [ -z "$FULL" ]; then
  fail 'spec map is empty'
else
  pass 'spec map has specs'
fi

while IFS= read -r spec; do
  [ -z "$spec" ] && continue
  if [ -f "$ROOT_DIR/web/e2e/$spec" ]; then
    pass "map spec exists: $spec"
  else
    fail "map spec missing on disk: $spec"
  fi
done < <(grep -vE '^[[:space:]]*(#|$)' "$MAP" | awk '{print $1}')

while IFS= read -r cover; do
  [ -z "$cover" ] && continue
  case "$cover" in
    src/*) ;;
    *) fail "cover must start with src/: $cover" && continue ;;
  esac
  if [ -e "$ROOT_DIR/web/$cover" ]; then
    pass "cover exists: $cover"
  else
    fail "cover does not exist under web/: $cover"
  fi
done < <(grep -vE '^[[:space:]]*(#|$)' "$MAP" | awk '{for (i=2; i<=NF; i++) print $i}' | sort -u)

# A map row without covers cannot select anything — reject typos.
row_without_cover=0
while IFS= read -r row; do
  [ -z "$row" ] && continue
  if [ "$(printf '%s\n' "$row" | wc -w)" -lt 2 ]; then
    fail "map row has no covers: $row"
    row_without_cover=$((row_without_cover + 1))
  fi
done < <(grep -vE '^[[:space:]]*(#|$)' "$MAP")
if [ "$row_without_cover" -eq 0 ]; then
  pass 'every map row has at least one cover'
fi

if [ "$failures" -eq 0 ]; then
  echo 'e2e-scope: ok'
  exit 0
fi

echo "e2e-scope: $failures failure(s)" >&2
exit 1
