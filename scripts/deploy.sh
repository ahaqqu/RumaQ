#!/usr/bin/env bash
set -euo pipefail

# ============================================================
# RumaQ deploy — v2 server deployment to the VPS (manual-only)
# ============================================================
# Usage:
#   ./scripts/deploy.sh server vps            # deploy the v2 server to the VPS
#   ./scripts/deploy.sh server vps --dry-run  # print the v2 deploy plan; uploads nothing
#   ./scripts/deploy.sh server vps --rollback # roll the v2 server back (vps-deploy --rollback)
# ============================================================

usage() {
  echo "Usage: $0 server vps [--dry-run|--rollback]"
}

if [[ "${1:-}" != "server" ]]; then
  if [[ -n "${1:-}" ]]; then
    echo "Unknown argument: $1"
  fi
  usage
  exit 1
fi

if [[ "${2:-}" != "vps" ]]; then
  echo "Unknown target: server ${2:-}"
  usage
  exit 1
fi

shift 2

DRY_RUN=false
ROLLBACK=false

for arg in "$@"; do
  case "$arg" in
    --dry-run)
      DRY_RUN=true
      ;;
    --rollback)
      ROLLBACK=true
      ;;
    *)
      echo "Unknown combination: server vps ${arg}"
      usage
      exit 1
      ;;
  esac
done

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

echo "=== RumaQ: v2 server (VPS) ==="
deploy_script="$ROOT_DIR/scripts/deploy/server-vps.sh"
if [[ ! -f $deploy_script ]]; then
  echo "Error: ${deploy_script} is missing."
  exit 1
fi
if [[ ! -x $deploy_script ]]; then
  echo "Error: ${deploy_script} is not executable (git update-index --chmod=+x)."
  exit 1
fi
DRY_RUN="$DRY_RUN" ROLLBACK="$ROLLBACK" bash "$deploy_script"

echo ""
echo "=== Done ==="
