#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

cd "$ROOT_DIR"
bunx tsx scripts/docs/generate-api-docs.ts
bunx vp fmt --write docs/API.md > /dev/null

# v2 OpenAPI documents (Phase 2, #763): generated inside server/, committed,
# and drift-checked by CI and scripts/check.sh (reaches.sh api-server).
bun run --cwd server openapi
