#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

cd "$ROOT_DIR"
# v2 OpenAPI documents and typed web API client: generated inside server/ and
# web/, committed, and drift-checked by CI and scripts/check.sh.
bun run --cwd server openapi
bun run --cwd web api:types
