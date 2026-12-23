#!/usr/bin/env bash
# server/scripts/v5-backup-setup-vps.sh — Interactive V5 backup setup &
# post-merge verification helper for the VPS (Refs #768, ahaqqu/vps#57).
#
# Subcommands:
#   init     Interactive idempotent AH2 provisioning on the VPS:
#            ensures /etc/rumaq-app, creates /etc/rumaq-app/restic.pass (only if
#            absent/empty), writes /etc/rumaq-app/backup.env atomically with
#            mode 0600 root:root, and initializes the restic R2 repository.
#   verify   Post-merge first-backup verification (run after merging
#            ahaqqu/vps#71 and waiting for the next :00/:15/:30/:45 vps-apply
#            tick): checks rumaq-backup timer/service units, runs one backup,
#            checks /var/lib/rumaq-ops/backup.status, counts restic snapshots
#            tagged 'rumaq', and runs read-only doctor.sh.
#
# Safety guarantees:
# - Never touches applier-managed nginx, systemd, sudoers, vps-ops, or
#   rumaq-app files.
# - Never echoes AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, or an existing
#   restic.pass.
# - Never passes secrets in CLI argv (restic receives credentials exclusively
#   by sourcing /etc/rumaq-app/backup.env inside a root subshell).
# - Never hardcodes IP addresses or personal usernames.
# - Cleans up all temp files via EXIT, HUP, INT, and TERM traps.
#
# Env:
#   RUMAQ_VPS_HOST   SSH destination (host or user@host, default: rumaq-vps)
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: server/scripts/v5-backup-setup-vps.sh <init|verify> [options]

Interactive V5 backup setup and verification helper running on the VPS over SSH.

Subcommands:
  init               Interactive idempotent AH2 provisioning: create or keep
                     /etc/rumaq-app/restic.pass, write /etc/rumaq-app/backup.env
                     (root:root 0600), and initialize the restic R2 repository
  verify             Verify rumaq-backup.timer/service after vps-apply, trigger
                     a backup run, verify backup.status and restic snapshots,
                     and run read-only /srv/vps-ops/doctor.sh

Options:
  --plan-only        Validate flags and print local + SSH + remote script plan
                     without connecting or mutating anything
  --bucket=<name>    Default R2 bucket name (default: rumaq-v2-backups;
                     init only)
  -h, --help         Print this help and exit

Refused (exit 2):
  Missing/unknown subcommand, unknown flag, extra positional args, --bucket on
  verify, invalid --bucket name, and invalid RUMAQ_VPS_HOST.
USAGE
}

die() {
  local code=$1
  shift
  printf '[v5-backup-setup-vps] %s\n' "$*" >&2
  exit "$code"
}

BUCKET_REGEX='^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'
HOST_PART='[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?'

if [ "$#" -eq 0 ]; then
  die 2 "missing subcommand (expected init or verify; see --help)"
fi

case "$1" in
  -h | --help)
    usage
    exit 0
    ;;
  init | verify)
    SUBCOMMAND="$1"
    shift
    ;;
  *)
    die 2 "unknown subcommand '$1' (expected init or verify; see --help)"
    ;;
esac

PLAN_ONLY=0
BUCKET="rumaq-v2-backups"
BUCKET_SET=0
HOST="${RUMAQ_VPS_HOST-rumaq-vps}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    -h | --help)
      usage
      exit 0
      ;;
    --plan-only)
      PLAN_ONLY=1
      ;;
    --bucket=*)
      BUCKET="${1#--bucket=}"
      BUCKET_SET=1
      ;;
    *)
      die 2 "unknown flag or argument '$1' (see --help)"
      ;;
  esac
  shift
done

if [ "$BUCKET_SET" = "1" ] && [ "$SUBCOMMAND" != "init" ]; then
  die 2 "--bucket is only valid with subcommand 'init'"
fi

case "$BUCKET" in
  *$'\n'* | *$'\r'*)
    die 2 "invalid --bucket (contains newline or CR)"
    ;;
esac
if [[ ! "$BUCKET" =~ $BUCKET_REGEX ]]; then
  die 2 "invalid --bucket '$BUCKET' (expected 3-63 chars: lowercase alphanumeric and internal hyphens)"
fi

case "$HOST" in
  "" | *$'\n'* | *$'\r'* | *[[:space:]]* | -*)
    die 2 "invalid RUMAQ_VPS_HOST '$HOST' (expected host or user@host)"
    ;;
esac
if [[ ! "$HOST" =~ ^($HOST_PART@)?$HOST_PART$ ]]; then
  die 2 "invalid RUMAQ_VPS_HOST '$HOST' (expected host or user@host)"
fi

# Single-quoted remote literal: zero shell interpolation of user arguments.
# All validated values arrive strictly as positional parameters ($1..$2) and
# are re-validated remotely before any sudo / restic / systemctl command runs.
IFS= read -r -d '' REMOTE_SCRIPT <<'REMOTE' || true
set -euo pipefail

SUBCOMMAND="${1:?subcommand required}"
BUCKET="${2:-rumaq-v2-backups}"

DEFAULT_BUCKET="rumaq-v2-backups"
RUMAQ_ENV_DIR="/etc/rumaq-app"
RESTIC_PASS_FILE="${RUMAQ_ENV_DIR}/restic.pass"
BACKUP_ENV_FILE="${RUMAQ_ENV_DIR}/backup.env"
BACKUP_STATUS_FILE="/var/lib/rumaq-ops/backup.status"

# --- VALIDATORS_START ---
BUCKET_REGEX='^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'
ACCOUNT_ID_REGEX='^[0-9a-fA-F]{32}$'
R2_CRED_REGEX='^[A-Za-z0-9/+_=.-]+$'

is_valid_bucket() {
  local val="$1"
  case "$val" in
    "" | *$'\n'* | *$'\r'*) return 1 ;;
  esac
  [[ "$val" =~ $BUCKET_REGEX ]]
}

is_valid_account_id() {
  local val="$1"
  case "$val" in
    "" | *$'\n'* | *$'\r'*) return 1 ;;
  esac
  [[ "$val" =~ $ACCOUNT_ID_REGEX ]]
}

is_valid_r2_credential() {
  local val="$1"
  case "$val" in
    "" | *$'\n'* | *$'\r'*) return 1 ;;
  esac
  [[ "$val" =~ $R2_CRED_REGEX ]]
}

is_valid_restic_pass() {
  local val="$1"
  case "$val" in
    "" | *$'\n'* | *$'\r'*) return 1 ;;
  esac
  return 0
}
# --- VALIDATORS_END ---

if [[ "$SUBCOMMAND" != "init" && "$SUBCOMMAND" != "verify" ]]; then
  echo "[remote] invalid subcommand: $SUBCOMMAND" >&2
  exit 2
fi
if ! is_valid_bucket "$BUCKET"; then
  echo "[remote] invalid bucket: $BUCKET" >&2
  exit 2
fi
if [ "$SUBCOMMAND" != "init" ] && [ "$BUCKET" != "$DEFAULT_BUCKET" ]; then
  echo "[remote] bucket override is only valid with init" >&2
  exit 2
fi

CLEANUP_FILES=()
cleanup() {
  local f
  for f in "${CLEANUP_FILES[@]}"; do
    [ -n "$f" ] || continue
    sudo -n rm -f "$f" 2>/dev/null || rm -f "$f" 2>/dev/null || true
  done
}
trap cleanup EXIT
trap 'cleanup; exit 129' HUP
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

prompt_sudo() {
  sudo -n true 2>/dev/null || {
    echo "--- sudo password required ---"
    sudo -v
  }
}

utc_ts() {
  date -u +%Y%m%dT%H%M%SZ
}

verify_root_600() {
  local path="$1"
  local stat_out
  stat_out="$(sudo stat -c '%U:%G %a' "$path")"
  if [ "$stat_out" != "root:root 600" ]; then
    echo "[init] unexpected ownership/mode on ${path}: ${stat_out} (expected root:root 600)" >&2
    exit 1
  fi
}

run_init() {
  echo "=== V5 Backup Setup (AH2): ${RUMAQ_ENV_DIR} & restic init ==="
  prompt_sudo

  sudo install -d -o root -g root -m 0750 "$RUMAQ_ENV_DIR"

  # Step 1: /etc/rumaq-app/restic.pass (never overwrite an existing file)
  if sudo test -s "$RESTIC_PASS_FILE"; then
    echo "[init] ok: kept existing ${RESTIC_PASS_FILE}"
  else
    local restic_pass=""
    printf 'Paste a restic password from your password manager, or press Enter to auto-generate one: '
    IFS= read -r -s restic_pass
    printf '\n'

    if [ -z "$restic_pass" ]; then
      if ! command -v openssl >/dev/null 2>&1; then
        echo "[init] openssl is required to auto-generate a restic password" >&2
        exit 1
      fi
      restic_pass="$(openssl rand -hex 32)"
      echo "[init] generated a new restic password (displayed ONCE below):"
      printf '  %s\n' "$restic_pass"
      echo "[init] IMPORTANT: Save this password in your password manager now and reuse it as GitHub secret RESTIC_PASSWORD."
    fi

    if ! is_valid_restic_pass "$restic_pass"; then
      unset restic_pass
      echo "[init] invalid restic password (must be non-empty without newline or CR)" >&2
      exit 1
    fi

    local pass_tmp pass_stage
    pass_tmp="$(umask 077 && mktemp)"
    CLEANUP_FILES+=("$pass_tmp")
    chmod 0600 "$pass_tmp"
    printf '%s\n' "$restic_pass" >"$pass_tmp"
    unset restic_pass

    pass_stage="$(sudo mktemp -p "$RUMAQ_ENV_DIR" .restic.pass.stage.XXXXXX)"
    CLEANUP_FILES+=("$pass_stage")
    sudo install -o root -g root -m 0600 "$pass_tmp" "$pass_stage"
    sudo mv -f "$pass_stage" "$RESTIC_PASS_FILE"
    rm -f "$pass_tmp"
    echo "[init] ok: created ${RESTIC_PASS_FILE}"
  fi

  # Step 2: /etc/rumaq-app/backup.env
  local account_id="" input_bucket="" bucket="" aws_access_key_id="" aws_secret_access_key=""
  printf 'Cloudflare Account ID (32 hex chars): '
  read -r account_id
  if ! is_valid_account_id "$account_id"; then
    echo "[init] invalid Cloudflare Account ID (expected 32 hex characters)" >&2
    exit 1
  fi
  account_id="${account_id,,}"

  printf 'R2 bucket name [%s]: ' "$BUCKET"
  read -r input_bucket
  if [ -n "$input_bucket" ]; then
    bucket="$input_bucket"
  else
    bucket="$BUCKET"
  fi
  if ! is_valid_bucket "$bucket"; then
    echo "[init] invalid R2 bucket name '${bucket}' (expected 3-63 chars: lowercase alphanumeric and internal hyphens)" >&2
    exit 1
  fi

  printf 'R2 AWS_ACCESS_KEY_ID (hidden): '
  IFS= read -r -s aws_access_key_id
  printf '\n'
  if ! is_valid_r2_credential "$aws_access_key_id"; then
    unset aws_access_key_id
    echo "[init] invalid AWS_ACCESS_KEY_ID (must be non-empty matching [A-Za-z0-9/+_=.-]+)" >&2
    exit 1
  fi

  printf 'R2 AWS_SECRET_ACCESS_KEY (hidden): '
  IFS= read -r -s aws_secret_access_key
  printf '\n'
  if ! is_valid_r2_credential "$aws_secret_access_key"; then
    unset aws_access_key_id aws_secret_access_key
    echo "[init] invalid AWS_SECRET_ACCESS_KEY (must be non-empty matching [A-Za-z0-9/+_=.-]+)" >&2
    exit 1
  fi

  local ts restic_repo env_tmp env_stage
  ts="$(utc_ts)"
  if sudo test -f "$BACKUP_ENV_FILE"; then
    sudo install -o root -g root -m 0600 "$BACKUP_ENV_FILE" "${BACKUP_ENV_FILE}.bak.${ts}"
    echo "[init] backed up ${BACKUP_ENV_FILE} -> ${BACKUP_ENV_FILE}.bak.${ts}"
  fi

  restic_repo="s3:https://${account_id}.r2.cloudflarestorage.com/${bucket}"
  env_tmp="$(umask 077 && mktemp)"
  CLEANUP_FILES+=("$env_tmp")
  chmod 0600 "$env_tmp"
  {
    printf 'RESTIC_REPOSITORY=%s\n' "$restic_repo"
    printf 'RESTIC_PASSWORD_FILE=%s\n' "$RESTIC_PASS_FILE"
    printf 'AWS_ACCESS_KEY_ID=%s\n' "$aws_access_key_id"
    printf 'AWS_SECRET_ACCESS_KEY=%s\n' "$aws_secret_access_key"
    printf '# RESTORE_TARGET_URL=postgres://postgres:CHANGE_ME@127.0.0.1:5432/rumaq_restore_scratch\n'
  } >"$env_tmp"
  unset aws_access_key_id aws_secret_access_key

  env_stage="$(sudo mktemp -p "$RUMAQ_ENV_DIR" .backup.env.stage.XXXXXX)"
  CLEANUP_FILES+=("$env_stage")
  sudo install -o root -g root -m 0600 "$env_tmp" "$env_stage"
  sudo mv -f "$env_stage" "$BACKUP_ENV_FILE"
  rm -f "$env_tmp"

  verify_root_600 "$RESTIC_PASS_FILE"
  verify_root_600 "$BACKUP_ENV_FILE"
  echo "[init] ok: wrote ${BACKUP_ENV_FILE} and verified root:root 600 on both files"

  # Step 3: Idempotent restic init via sourced env inside a root subshell (zero secrets in argv)
  sudo bash -c '
    set -euo pipefail
    set -a
    . /etc/rumaq-app/backup.env
    set +a
    command -v restic >/dev/null 2>&1 || { echo "[init] restic is not installed" >&2; exit 1; }
    if restic snapshots --no-cache >/dev/null 2>&1; then
      echo "[init] ok: restic repository already initialized"
    else
      echo "[init] initializing restic repository..."
      restic init --no-cache
      restic snapshots --no-cache >/dev/null
      echo "[init] ok: restic repository initialized and verified"
    fi
  '

  echo "[init] GitHub secret RESTIC_REPOSITORY value:"
  printf '  %s\n' "$restic_repo"
}

run_verify() {
  echo "=== V5 Backup Verification ==="
  prompt_sudo

  if ! sudo systemctl cat rumaq-backup.timer >/dev/null 2>&1 || ! sudo systemctl cat rumaq-backup.service >/dev/null 2>&1; then
    echo "[verify] rumaq-backup.timer or rumaq-backup.service is not installed yet." >&2
    echo "[verify] Wait for the next :00/:15/:30/:45 vps-apply tick after merging ahaqqu/vps#71, then re-run verify." >&2
    exit 1
  fi
  echo "[verify] ok: rumaq-backup.timer and rumaq-backup.service units exist"

  local timer_enabled timer_active
  timer_enabled="$(sudo systemctl is-enabled rumaq-backup.timer 2>/dev/null || true)"
  if [ "$timer_enabled" != "enabled" ]; then
    echo "[verify] rumaq-backup.timer is not enabled (state: ${timer_enabled:-unknown})" >&2
    exit 1
  fi
  timer_active="$(sudo systemctl is-active rumaq-backup.timer 2>/dev/null || true)"
  if [ "$timer_active" != "active" ]; then
    echo "[verify] rumaq-backup.timer is not active (state: ${timer_active:-unknown})" >&2
    exit 1
  fi
  echo "[verify] ok: rumaq-backup.timer is enabled and active"

  echo "[verify] starting rumaq-backup.service..."
  sudo systemctl start rumaq-backup.service
  echo "[verify] ok: rumaq-backup.service completed"

  if ! sudo test -s "$BACKUP_STATUS_FILE"; then
    echo "[verify] missing or empty ${BACKUP_STATUS_FILE}" >&2
    exit 1
  fi
  if ! sudo grep -Eq '^status=ok$' "$BACKUP_STATUS_FILE"; then
    echo "[verify] ${BACKUP_STATUS_FILE} does not report status=ok" >&2
    sudo grep -E '^(status|timestamp|ts|started_at|finished_at|last_run|last_ok|last_success|snapshot_id|backup_id|bytes|size_bytes|db_bytes|dump_bytes|duration|duration_s|elapsed_s|exit_code|component|tag|error|reason)=' "$BACKUP_STATUS_FILE" >&2 || true
    exit 1
  fi
  echo "[verify] ok: ${BACKUP_STATUS_FILE} reports status=ok"
  sudo grep -E '^(status|timestamp|ts|started_at|finished_at|last_run|last_ok|last_success|snapshot_id|backup_id|bytes|size_bytes|db_bytes|dump_bytes|duration|duration_s|elapsed_s|exit_code|component|tag)=' "$BACKUP_STATUS_FILE" || true

  sudo test -s "$BACKUP_ENV_FILE" || {
    echo "[verify] missing or empty ${BACKUP_ENV_FILE}" >&2
    exit 1
  }
  sudo test -s "$RESTIC_PASS_FILE" || {
    echo "[verify] missing or empty ${RESTIC_PASS_FILE}" >&2
    exit 1
  }

  local snap_count
  snap_count="$(sudo bash -c '
    set -euo pipefail
    set -a
    . /etc/rumaq-app/backup.env
    set +a
    command -v restic >/dev/null 2>&1 || { echo "[verify] restic is not installed" >&2; exit 1; }
    restic snapshots --tag rumaq --no-cache --json | python3 -c "import json, sys; d = json.load(sys.stdin); print(len(d) if isinstance(d, list) else 0)"
  ')"
  if [[ ! "$snap_count" =~ ^[1-9][0-9]*$ ]]; then
    echo "[verify] expected >= 1 restic snapshot tagged 'rumaq', found: ${snap_count:-0}" >&2
    exit 1
  fi
  echo "[verify] ok: found ${snap_count} restic snapshot(s) tagged 'rumaq'"

  echo "[verify] running read-only doctor.sh..."
  sudo bash /srv/vps-ops/doctor.sh
}

case "$SUBCOMMAND" in
  init)
    run_init
    ;;
  verify)
    run_verify
    ;;
esac
REMOTE

remote_args=(
  "$SUBCOMMAND"
  "$BUCKET"
)

quoted_remote_args=""
for arg in "${remote_args[@]}"; do
  quoted_remote_args+=" '$arg'"
done

if [ "$PLAN_ONLY" = "1" ]; then
  cat <<PLAN
[v5-backup-setup-vps] plan-only (no SSH connection, zero VPS mutations):
  host:       $HOST
  subcommand: $SUBCOMMAND
  bucket:     $BUCKET

SSH execution plan:
  ssh -t -- '$HOST' "s=\"\$(mktemp)\" && chmod 0600 \"\$s\" && trap 'rm -f \"\$s\"' EXIT && trap 'rm -f \"\$s\"; exit 129' HUP && trap 'rm -f \"\$s\"; exit 130' INT && trap 'rm -f \"\$s\"; exit 143' TERM && printf '%s' '<base64(REMOTE_SCRIPT)>' | base64 -d > \"\$s\" && bash \"\$s\"${quoted_remote_args}"

Remote script (single-quoted literal, positional args \$1..):
---
${REMOTE_SCRIPT}---
PLAN
  exit 0
fi

command -v ssh >/dev/null 2>&1 || die 1 "ssh is required"
command -v base64 >/dev/null 2>&1 || die 1 "base64 is required"

encoded_remote="$(printf '%s' "$REMOTE_SCRIPT" | base64 | tr -d '\n')"
remote_cmd="s=\"\$(mktemp)\" && chmod 0600 \"\$s\" && trap 'rm -f \"\$s\"' EXIT && trap 'rm -f \"\$s\"; exit 129' HUP && trap 'rm -f \"\$s\"; exit 130' INT && trap 'rm -f \"\$s\"; exit 143' TERM && printf '%s' '${encoded_remote}' | base64 -d > \"\$s\" && bash \"\$s\"${quoted_remote_args}"

ssh -t -- "$HOST" "$remote_cmd"
