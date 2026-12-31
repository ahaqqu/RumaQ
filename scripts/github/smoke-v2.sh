#!/usr/bin/env bash
set -euo pipefail

# ============================================================
# scripts/github/smoke-v2.sh — fail-closed v2 production smoke
# ============================================================
# Verifies the v2 VPS origin behind rumaq.ahaqqu.com (overrideable
# via RUMAQ_V2_URL for local/staging checks). Every assertion is
# fail-closed: missing tooling, transport errors, unexpected status
# codes, malformed JSON, missing SSR state, wrong OIDC redirect
# target/client_id, or an exposed internal route exits non-zero.
#
# Env:
#   RUMAQ_V2_URL  default https://rumaq.ahaqqu.com
# ============================================================

BASE_URL="${RUMAQ_V2_URL:-https://rumaq.ahaqqu.com}"
BASE_URL="${BASE_URL%/}"

# smoke.yml parses this marker to name the failing check in its issue.
CURRENT_CHECK="smoke prerequisites"

pass() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s\n' "$1" >&2
  printf 'smoke-v2: failing check: %s\n' "$CURRENT_CHECK" >&2
  exit 1
}

for cmd in curl jq; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    fail "required command '$cmd' is not installed"
  fi
done

if ! TMP_DIR="$(mktemp -d)"; then
  fail "could not create a temporary directory"
fi
trap 'rm -rf "$TMP_DIR"' EXIT

HEADERS_FILE="$TMP_DIR/headers"
BODY_FILE="$TMP_DIR/body"

# request <path> — fetch without following redirects, writing headers/body to
# TMP_DIR and printing the 3-digit HTTP status code to stdout.
request() {
  local path="$1" status
  : >"$HEADERS_FILE"
  : >"$BODY_FILE"
  status="$(curl -sS --max-time 30 -D "$HEADERS_FILE" -o "$BODY_FILE" -w '%{http_code}' "${BASE_URL}${path}")"
  printf '%s\n' "$status"
}

echo "=== Smoke v2: ${BASE_URL} ==="

CURRENT_CHECK="healthz"

# 1. GET /healthz -> HTTP 200
status="$(request "/healthz")"
if [[ "$status" != "200" ]]; then
  fail "GET /healthz expected HTTP 200, got ${status}"
fi
pass "GET /healthz -> 200"

CURRENT_CHECK="readyz"

# 2. GET /readyz -> HTTP 200 and JSON .status == "ready"
status="$(request "/readyz")"
if [[ "$status" != "200" ]]; then
  fail "GET /readyz expected HTTP 200, got ${status}"
fi
if ! jq -e '.status == "ready"' "$BODY_FILE" >/dev/null 2>&1; then
  fail "GET /readyz expected JSON .status == \"ready\""
fi
pass "GET /readyz -> 200 (.status == \"ready\")"

CURRENT_CHECK="public API meta"

# 3. GET /api/v1/meta -> HTTP 200 JSON (.asOf string + .enabledPublicStoreCount numeric)
status="$(request "/api/v1/meta")"
if [[ "$status" != "200" ]]; then
  fail "GET /api/v1/meta expected HTTP 200, got ${status}"
fi
if ! jq -e '(.asOf | type == "string" and length > 0) and (.enabledPublicStoreCount | type == "number")' "$BODY_FILE" >/dev/null 2>&1; then
  fail "GET /api/v1/meta expected non-empty .asOf string and numeric .enabledPublicStoreCount"
fi
pass "GET /api/v1/meta -> 200 (.asOf + numeric .enabledPublicStoreCount)"

CURRENT_CHECK="home SSR"

# 4. GET / -> HTTP 200 SSR HTML containing __RUMAQ_SSR_STATE__
status="$(request "/")"
if [[ "$status" != "200" ]]; then
  fail "GET / expected HTTP 200, got ${status}"
fi
if ! grep -qF '__RUMAQ_SSR_STATE__' "$BODY_FILE"; then
  fail "GET / expected SSR HTML containing __RUMAQ_SSR_STATE__"
fi
pass "GET / -> 200 (SSR HTML contains __RUMAQ_SSR_STATE__)"

# 4b. Client source maps must not be served: a .map next to a client chunk
#     exposes sourcesContent (full client source, #1147). Derive a real
#     /assets/*.js chunk from the home HTML just fetched, prove the chunk
#     itself is served, then require its map to answer exactly 404 (fail
#     closed on any other status) and expose no sourcesContent.
entry_asset="$(grep -oE '/assets/[A-Za-z0-9._-]+\.js' "$BODY_FILE" | head -n 1 || true)"
if [[ -z "$entry_asset" ]]; then
  fail "GET / HTML did not reference an /assets/*.js chunk"
fi

CURRENT_CHECK="client source map"

status="$(request "${entry_asset}")"
if [[ "$status" != "200" ]]; then
  fail "GET ${entry_asset} expected HTTP 200 for the entry chunk, got ${status}"
fi
pass "GET ${entry_asset} -> 200 (entry chunk)"
status="$(request "${entry_asset}.map")"
if grep -qF 'sourcesContent' "$BODY_FILE"; then
  fail "GET ${entry_asset}.map body exposes sourcesContent (status ${status})"
fi
case "$status" in
  404) ;;
  *) fail "GET ${entry_asset}.map expected HTTP 404 (source maps must not be public), got ${status}" ;;
esac
pass "GET ${entry_asset}.map -> 404 (source map not served)"

CURRENT_CHECK="Workbox precache"

# 5. Workbox precache URLs -> HTTP 200. The service worker's install() rejects
#    the whole precache on any 404, leaving the previous worker (and its old
#    navigation fallback) active; /index.html is also the SPA shell the
#    browser falls back to on an app-route refresh.
for precache_path in /index.html /privacy/index.html /credits/index.html; do
  status="$(request "${precache_path}")"
  if [[ "$status" != "200" ]]; then
    fail "GET ${precache_path} expected HTTP 200 for the Workbox precache, got ${status}"
  fi
  pass "GET ${precache_path} -> 200 (Workbox precache)"
done

CURRENT_CHECK="AutQ sign-in redirect"

# 6. GET /account/signin -> HTTP 302 pointing to https://autq.ahaqqu.com/authorize with client_id=rumaq
status="$(request "/account/signin")"
if [[ "$status" != "302" ]]; then
  fail "GET /account/signin expected HTTP 302, got ${status}"
fi
location="$(awk 'BEGIN{IGNORECASE=1} /^location:/{sub(/^[^:]*:[[:space:]]*/, ""); sub(/\r$/, ""); print; exit}' "$HEADERS_FILE")"
case "$location" in
  https://autq.ahaqqu.com/authorize\?*)
    ;;
  *)
    fail "GET /account/signin Location must point to https://autq.ahaqqu.com/authorize, got '${location}'"
    ;;
esac
query="${location#*\?}"
if ! printf '%s' "$query" | grep -qE '(^|&)client_id=rumaq(&|$)'; then
  fail "GET /account/signin Location query missing client_id=rumaq (got '${location}')"
fi
pass "GET /account/signin -> 302 (https://autq.ahaqqu.com/authorize with client_id=rumaq)"

CURRENT_CHECK="internal route seal"

# 7. GET /internal/v1/runs -> HTTP 404 (outer nginx seal intact)
status="$(request "/internal/v1/runs")"
if [[ "$status" != "404" ]]; then
  fail "GET /internal/v1/runs expected HTTP 404 (outer nginx seal), got ${status}"
fi
pass "GET /internal/v1/runs -> 404 (outer nginx seal intact)"

echo "smoke-v2: ok"
