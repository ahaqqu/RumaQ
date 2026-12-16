#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"

export RUMAQ_PROD_URL="${RUMAQ_PROD_URL:-https://rumaq-v1.ahaqqu.com}"

echo "=== Smoke: legacy v1 live automation tests (${RUMAQ_PROD_URL}) ==="
"$ROOT_DIR/scripts/test.sh" automation-live
