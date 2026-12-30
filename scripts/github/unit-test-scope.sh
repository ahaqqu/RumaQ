#!/usr/bin/env bash
# Decides whether a v2 unit-test suite is worth running.
#
# Usage: unit-test-scope.sh <server|web> [--from-stdin]
#
# The v2 suites (`server`, `web`) run from their standalone directories:
#   - Each runs on its own workspace, the shared test plumbing under scripts/,
#     root manifests and anything unknown.
#   - `web` also runs on server/openapi/web-api.json and the server CSP/SSR
#     runtime closure imported by web/e2e/ssr-csp-server.ts (platform
#     HTTP/crypto/log/db + storage port, contract/domain types, core feature
#     barrels such as publication, and modules/public/*).
#   - Docs, skills, Markdown and unrelated sources skip them.
#
# --from-stdin takes the path list from stdin, which the offline guard test
# uses and a shell can use to check a hypothetical change set. Without it the
# list comes from changed-paths.sh, which carries the change-set resolution.
#
# The verdict protocol is lib/scope-verdict.sh: stdout "run|skip <why>",
# exit 0; an error prints no verdict and exits non-zero (audit M1).
set -uo pipefail

suite=${1:-}
case "$suite" in
  server | web) ;;
  *)
    echo "unit-test-scope: suite must be 'server' or 'web'" >&2
    exit 2
    ;;
esac
shift || true

. "$(cd "$(dirname "$0")" && pwd)/lib/scope-verdict.sh"

scope_gate_main "unit/$suite" "unit-test-scope($suite)" \
  "change set cannot reach the $suite suite" \
  "a changed path can reach the $suite suite" "$@"
