#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
exec bun "$ROOT_DIR/scripts/admin-review.ts" "$@"
