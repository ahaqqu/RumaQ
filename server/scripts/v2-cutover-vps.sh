#!/usr/bin/env bash
# server/scripts/v2-cutover-vps.sh — Interactive Phase 6 cutover helper for the VPS
# (ahaqqu/RumaQ#767).
#
# Subcommands:
#   pre-merge   Run AE1 (AutQ RP client 'rumaq'), AE2 (TLS cert + site.env),
#               and AE3 (pre-cutover PostgreSQL backup) in order (or --step=...).
#   cutover     Run AE7 (update 3 non-secret keys in web-api.env, restart
#               rumaq-web-api.service, verify /readyz and /account/signin).
#   finalize    Optional post-cutover cleanup: revoke temporary 'rumaq-v2' AutQ
#               client, verify webroot dry-run renewal (and optionally reconfigure
#               renewal to webroot), and run read-only doctor.sh.
#
# Safety guarantees:
# - Never edits applier-managed nginx, systemd, sudoers, vps-ops, or rumaq-app files.
# - Never reads/prints secret values from env files or AutQ admin-token.
# - Passes bearer tokens exclusively via curl -K - stdin config (never argv).
# - Never hardcodes IP addresses or personal usernames.
#
# Env:
#   RUMAQ_VPS_HOST   SSH destination (host or user@host, default: rumaq-vps)
set -euo pipefail

usage() {
  cat <<'USAGE'
Usage: server/scripts/v2-cutover-vps.sh <pre-merge|cutover|finalize> [options]

Interactive Phase 6 cutover helper running on the VPS over SSH.

Subcommands:
  pre-merge                 Run AE1 (AutQ RP client), AE2 (TLS cert + site.env),
                            and AE3 (manual pre-cutover PostgreSQL backup)
  cutover                   Run AE7 (update web-api.env OIDC/origin keys, restart
                            rumaq-web-api.service, verify /readyz and /account/signin)
  finalize                  Revoke temporary 'rumaq-v2' AutQ client, check webroot
                            renewal readiness, and run read-only doctor.sh

Options:
  --plan-only               Validate flags and print local + SSH + remote script plan
                            without connecting or mutating anything
  --step=ae1|ae2|ae3        Run a single pre-merge step (pre-merge only)
  --cert-method=dns|webroot Certbot challenge method for AE2 (default: dns; pre-merge only)
  --switch-webroot-renew    Reconfigure certbot renewal to webroot (finalize only)
  --domain=<fqdn>           Target public FQDN (default: rumaq.ahaqqu.com)
  --old-domain=<fqdn>       Previous public FQDN (default: rumaq-v2.ahaqqu.com)
  -h, --help                Print this help and exit

Refused (exit 2):
  Missing/unknown subcommand, unknown flag, extra positional args, --step or
  --cert-method outside pre-merge, --switch-webroot-renew outside finalize,
  invalid FQDNs, --domain equal to --old-domain, and invalid RUMAQ_VPS_HOST.
USAGE
}

die() {
  local code=$1
  shift
  printf '[v2-cutover-vps] %s\n' "$*" >&2
  exit "$code"
}

FQDN_REGEX='^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
HOST_PART='[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?'

if [ "$#" -eq 0 ]; then
  die 2 "missing subcommand (expected pre-merge, cutover, or finalize; see --help)"
fi

case "$1" in
  -h | --help)
    usage
    exit 0
    ;;
  pre-merge | cutover | finalize)
    SUBCOMMAND="$1"
    shift
    ;;
  *)
    die 2 "unknown subcommand '$1' (expected pre-merge, cutover, or finalize; see --help)"
    ;;
esac

PLAN_ONLY=0
STEP=""
STEP_SET=0
CERT_METHOD="dns"
CERT_METHOD_SET=0
SWITCH_WEBROOT_RENEW=0
DOMAIN="rumaq.ahaqqu.com"
OLD_DOMAIN="rumaq-v2.ahaqqu.com"
HOST="${RUMAQ_VPS_HOST:-rumaq-vps}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    -h | --help)
      usage
      exit 0
      ;;
    --plan-only)
      PLAN_ONLY=1
      ;;
    --step=*)
      STEP="${1#--step=}"
      STEP_SET=1
      ;;
    --cert-method=*)
      CERT_METHOD="${1#--cert-method=}"
      CERT_METHOD_SET=1
      ;;
    --switch-webroot-renew)
      SWITCH_WEBROOT_RENEW=1
      ;;
    --domain=*)
      DOMAIN="${1#--domain=}"
      ;;
    --old-domain=*)
      OLD_DOMAIN="${1#--old-domain=}"
      ;;
    *)
      die 2 "unknown flag or argument '$1' (see --help)"
      ;;
  esac
  shift
done

if [ "$STEP_SET" = "1" ]; then
  if [ "$SUBCOMMAND" != "pre-merge" ]; then
    die 2 "--step is only valid with subcommand 'pre-merge'"
  fi
  if [[ "$STEP" != "ae1" && "$STEP" != "ae2" && "$STEP" != "ae3" ]]; then
    die 2 "invalid --step '$STEP' (expected ae1, ae2, or ae3)"
  fi
fi

if [ "$CERT_METHOD_SET" = "1" ]; then
  if [ "$SUBCOMMAND" != "pre-merge" ]; then
    die 2 "--cert-method is only valid with subcommand 'pre-merge'"
  fi
  if [[ "$CERT_METHOD" != "dns" && "$CERT_METHOD" != "webroot" ]]; then
    die 2 "invalid --cert-method '$CERT_METHOD' (expected dns or webroot)"
  fi
fi

if [ "$SWITCH_WEBROOT_RENEW" = "1" ] && [ "$SUBCOMMAND" != "finalize" ]; then
  die 2 "--switch-webroot-renew is only valid with subcommand 'finalize'"
fi

if [[ ! "$DOMAIN" =~ $FQDN_REGEX ]]; then
  die 2 "invalid --domain '$DOMAIN' (expected lowercase FQDN)"
fi

if [[ ! "$OLD_DOMAIN" =~ $FQDN_REGEX ]]; then
  die 2 "invalid --old-domain '$OLD_DOMAIN' (expected lowercase FQDN)"
fi

if [ "$DOMAIN" = "$OLD_DOMAIN" ]; then
  die 2 "--domain and --old-domain must differ (both are '$DOMAIN')"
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
# All validated values arrive strictly as positional parameters ($1..$6) and
# are re-validated remotely before any sudo / curl / certbot / pg_dump runs.
IFS= read -r -d '' REMOTE_SCRIPT <<'REMOTE' || true
set -euo pipefail

SUBCOMMAND="${1:?subcommand required}"
DOMAIN="${2:?domain required}"
OLD_DOMAIN="${3:?old_domain required}"
STEP="${4-}"
CERT_METHOD="${5:-dns}"
SWITCH_WEBROOT_RENEW="${6:-0}"

FQDN_REGEX='^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
AUTQ_BASE="http://127.0.0.1:8090"
AUTQ_TOKEN_FILE="/etc/autq/secrets/admin-token"
RUMAQ_WEB_API_BASE="http://127.0.0.1:8095"
RUMAQ_ENV_DIR="/etc/rumaq-app"
SITE_ENV="${RUMAQ_ENV_DIR}/site.env"
WEB_API_ENV="${RUMAQ_ENV_DIR}/web-api.env"
BACKUP_DIR="/var/backups/rumaq"
OLD_CLIENT="rumaq-v2"
NEW_CLIENT="rumaq"

if [[ "$SUBCOMMAND" != "pre-merge" && "$SUBCOMMAND" != "cutover" && "$SUBCOMMAND" != "finalize" ]]; then
  echo "[remote] invalid subcommand: $SUBCOMMAND" >&2
  exit 2
fi
if [[ ! "$DOMAIN" =~ $FQDN_REGEX ]]; then
  echo "[remote] invalid domain: $DOMAIN" >&2
  exit 2
fi
if [[ ! "$OLD_DOMAIN" =~ $FQDN_REGEX ]]; then
  echo "[remote] invalid old_domain: $OLD_DOMAIN" >&2
  exit 2
fi
if [ "$DOMAIN" = "$OLD_DOMAIN" ]; then
  echo "[remote] domain and old_domain must differ" >&2
  exit 2
fi
if [ -n "$STEP" ]; then
  if [ "$SUBCOMMAND" != "pre-merge" ]; then
    echo "[remote] step is only valid with pre-merge" >&2
    exit 2
  fi
  if [[ "$STEP" != "ae1" && "$STEP" != "ae2" && "$STEP" != "ae3" ]]; then
    echo "[remote] invalid step: $STEP" >&2
    exit 2
  fi
fi
if [[ "$CERT_METHOD" != "dns" && "$CERT_METHOD" != "webroot" ]]; then
  echo "[remote] invalid cert_method: $CERT_METHOD" >&2
  exit 2
fi
if [ "$SUBCOMMAND" != "pre-merge" ] && [ "$CERT_METHOD" != "dns" ]; then
  echo "[remote] cert_method override is only valid with pre-merge" >&2
  exit 2
fi
if [[ "$SWITCH_WEBROOT_RENEW" != "0" && "$SWITCH_WEBROOT_RENEW" != "1" ]]; then
  echo "[remote] invalid switch_webroot_renew flag: $SWITCH_WEBROOT_RENEW" >&2
  exit 2
fi
if [ "$SWITCH_WEBROOT_RENEW" = "1" ] && [ "$SUBCOMMAND" != "finalize" ]; then
  echo "[remote] switch_webroot_renew is only valid with finalize" >&2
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

sudo -n true 2>/dev/null || {
  echo "--- sudo password required ---"
  sudo -v
}

utc_ts() {
  date -u +%Y%m%dT%H%M%SZ
}

# --- SAN_MATCH_START ---
escape_ere() {
  printf '%s' "$1" | sed 's/[][\.^$*+?(){}|]/\\&/g'
}

san_matches_domain() {
  local san_out="$1"
  local domain="$2"
  local domain_ere
  domain_ere="$(escape_ere "$domain")"
  printf '%s\n' "$san_out" | grep -Eq "(^|[[:space:],])DNS:${domain_ere}([[:space:]]*,|[[:space:]]*\$)"
}
# --- SAN_MATCH_END ---

# Atomically update KEY=VALUE entries in an env file without echoing any value.
# Replaces active KEY=... (dropping duplicate active lines), else replaces the
# first commented # KEY=..., else appends KEY=VALUE. Preserves all other lines
# byte-for-byte.
run_env_updater() {
  local target_file="$1"
  shift
  sudo python3 - "$target_file" "$@" <<'PY'
# --- ENV_UPDATER_PY_START ---
import os
import re
import sys
import tempfile


def update_env_file(target_path, assignments):
    updates = {}
    ordered_keys = []
    for item in assignments:
        if "=" not in item:
            raise ValueError(f"invalid assignment (missing '=') for entry {item.split('=', 1)[0]!r}")
        key, value = item.split("=", 1)
        if not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key):
            raise ValueError(f"invalid env key name: {key!r}")
        if "\n" in value or "\r" in value or "\0" in value:
            raise ValueError(f"control character in value for key: {key}")
        if key not in updates:
            ordered_keys.append(key)
        updates[key] = value

    if os.path.exists(target_path):
        with open(target_path, "r", encoding="utf-8", newline="") as fh:
            lines = fh.readlines()
    else:
        lines = []

    active_patterns = {
        key: re.compile(rf"^[ \t]*{re.escape(key)}[ \t]*=")
        for key in ordered_keys
    }
    comment_patterns = {
        key: re.compile(rf"^[ \t]*#[ \t]*{re.escape(key)}[ \t]*=")
        for key in ordered_keys
    }

    has_active = {
        key: any(active_patterns[key].match(line) for line in lines)
        for key in ordered_keys
    }
    placed = set()
    new_lines = []

    for line in lines:
        eol = "\r\n" if line.endswith("\r\n") else ("\n" if line.endswith("\n") else "")
        handled = False
        for key in ordered_keys:
            if has_active[key]:
                if active_patterns[key].match(line):
                    if key not in placed:
                        line_eol = eol if eol else "\n"
                        new_lines.append(f"{key}={updates[key]}{line_eol}")
                        placed.add(key)
                    handled = True
                    break
            elif key not in placed and comment_patterns[key].match(line):
                line_eol = eol if eol else "\n"
                new_lines.append(f"{key}={updates[key]}{line_eol}")
                placed.add(key)
                handled = True
                break
        if not handled:
            new_lines.append(line)

    missing = [key for key in ordered_keys if key not in placed]
    if missing:
        if new_lines and not new_lines[-1].endswith(("\n", "\r\n")):
            new_lines[-1] = new_lines[-1] + "\n"
        for key in missing:
            new_lines.append(f"{key}={updates[key]}\n")

    parent = os.path.dirname(os.path.abspath(target_path)) or "."
    old_umask = os.umask(0o077)
    tmp_path = None
    try:
        fd, tmp_path = tempfile.mkstemp(dir=parent, prefix=".env.update.")
        try:
            os.fchmod(fd, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8", newline="") as out:
                out.writelines(new_lines)
                out.flush()
                os.fsync(out.fileno())
        except Exception:
            try:
                os.close(fd)
            except OSError:
                pass
            raise
        if os.geteuid() == 0:
            os.chown(tmp_path, 0, 0)
        os.replace(tmp_path, target_path)
        tmp_path = None
    finally:
        os.umask(old_umask)
        if tmp_path is not None and os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass

    return ordered_keys


def main():
    if len(sys.argv) < 3:
        sys.stderr.write("usage: env_updater <target_path> KEY=VALUE [KEY=VALUE ...]\n")
        return 2
    target_path = sys.argv[1]
    updated = update_env_file(target_path, sys.argv[2:])
    sys.stdout.write(f"[env] updated {len(updated)} key(s): {', '.join(updated)}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
# --- ENV_UPDATER_PY_END ---
PY
}

check_autq_ready() {
  sudo test -s "$AUTQ_TOKEN_FILE" || {
    echo "[autq] missing or empty $AUTQ_TOKEN_FILE" >&2
    exit 1
  }
  local code
  code="$(curl -sS --max-time 10 -o /dev/null -w '%{http_code}' "${AUTQ_BASE}/healthz" || echo "000")"
  if [ "$code" != "200" ]; then
    echo "[autq] healthz check failed (HTTP $code)" >&2
    exit 1
  fi
}

# Execute curl against AutQ admin API passing the bearer token exclusively on
# stdin via -K -. Sets AUTQ_HTTP_CODE and writes response body to output file.
autq_curl() {
  local method="$1"
  local path="$2"
  local out_file="$3"
  local body="${4-}"

  local token escaped
  token="$(sudo cat "$AUTQ_TOKEN_FILE")"
  if [ -z "$token" ]; then
    echo "[autq] empty bearer token in $AUTQ_TOKEN_FILE" >&2
    exit 1
  fi
  if [[ "$token" == *$'\n'* || "$token" == *$'\r'* ]]; then
    echo "[autq] invalid control character in bearer token" >&2
    exit 1
  fi
  escaped="${token//\\/\\\\}"
  escaped="${escaped//\"/\\\"}"

  if [ -n "$body" ]; then
    AUTQ_HTTP_CODE="$(
      printf 'header = "Authorization: Bearer %s"\n' "$escaped" |
        curl -sS --max-time 15 -K - \
          -X "$method" \
          -H "Content-Type: application/json" \
          --data-binary "$body" \
          -o "$out_file" \
          -w '%{http_code}' \
          "${AUTQ_BASE}${path}"
    )"
  else
    AUTQ_HTTP_CODE="$(
      printf 'header = "Authorization: Bearer %s"\n' "$escaped" |
        curl -sS --max-time 15 -K - \
          -X "$method" \
          -o "$out_file" \
          -w '%{http_code}' \
          "${AUTQ_BASE}${path}"
    )"
  fi
  unset token escaped
}

inspect_autq_client() {
  local json_file="$1"
  local target_client="$2"
  local expect_mode="$3" # exact_rp | absent_or_revoked
  shift 3
  python3 - "$json_file" "$target_client" "$expect_mode" "$@" <<'PY'
import json
import sys

json_path, target_client, expect_mode, *expected_uris = sys.argv[1:]
with open(json_path, "r", encoding="utf-8") as fh:
    data = json.load(fh)

clients = data.get("clients")
if not isinstance(clients, list):
    sys.stderr.write("[autq] unexpected /internal/admin/clients payload shape\n")
    raise SystemExit(1)

match = next((c for c in clients if isinstance(c, dict) and c.get("client_id") == target_client), None)

if expect_mode == "absent_or_revoked":
    if match is None:
        print("ABSENT")
        raise SystemExit(0)
    if match.get("revoked_at") is not None or match.get("revoked") is True:
        print("REVOKED")
        raise SystemExit(0)
    sys.stderr.write(f"[autq] client '{target_client}' is still active\n")
    raise SystemExit(1)

if match is None:
    print("ABSENT")
    raise SystemExit(0)

if match.get("revoked_at") is not None or match.get("revoked") is True:
    sys.stderr.write(f"[autq] client '{target_client}' exists but is revoked\n")
    raise SystemExit(1)

kind = match.get("kind")
if kind is not None and kind != "rp":
    sys.stderr.write(f"[autq] client '{target_client}' exists with unexpected kind '{kind}'\n")
    raise SystemExit(1)

raw_uris = match.get("redirect_uris")
if isinstance(raw_uris, str):
    uris = json.loads(raw_uris)
elif isinstance(raw_uris, list):
    uris = raw_uris
else:
    sys.stderr.write(f"[autq] client '{target_client}' has invalid redirect_uris field\n")
    raise SystemExit(1)

if not isinstance(uris, list) or not all(isinstance(u, str) for u in uris):
    sys.stderr.write(f"[autq] client '{target_client}' redirect_uris is not a string list\n")
    raise SystemExit(1)

if set(uris) != set(expected_uris):
    sys.stderr.write(
        f"[autq] client '{target_client}' redirect_uris mismatch: "
        f"found={sorted(set(uris))} expected={sorted(set(expected_uris))}\n"
    )
    raise SystemExit(1)

print("OK_PRESENT")
PY
}

run_ae1() {
  echo "=== AE1: AutQ RP client '${NEW_CLIENT}' ==="
  check_autq_ready

  local cb_new="https://${DOMAIN}/account/callback"
  local cb_old="https://${OLD_DOMAIN}/account/callback"
  local resp_file
  resp_file="$(mktemp)"
  CLEANUP_FILES+=("$resp_file")
  chmod 0600 "$resp_file"

  autq_curl GET "/internal/admin/clients" "$resp_file"
  if [ "$AUTQ_HTTP_CODE" != "200" ]; then
    echo "[ae1] GET /internal/admin/clients failed (HTTP $AUTQ_HTTP_CODE)" >&2
    exit 1
  fi

  local state
  state="$(inspect_autq_client "$resp_file" "$NEW_CLIENT" exact_rp "$cb_new" "$cb_old")"
  if [ "$state" = "OK_PRESENT" ]; then
    echo "[ae1] ok: AutQ client '${NEW_CLIENT}' already registered with both callback URIs"
    return 0
  fi

  local payload
  payload="$(python3 -c 'import json, sys; print(json.dumps({"client_id": sys.argv[1], "kind": "rp", "redirect_uris": [sys.argv[2], sys.argv[3]]}))' \
    "$NEW_CLIENT" "$cb_new" "$cb_old")"
  autq_curl POST "/internal/admin/clients" "$resp_file" "$payload"
  if [ "$AUTQ_HTTP_CODE" != "200" ] && [ "$AUTQ_HTTP_CODE" != "201" ]; then
    echo "[ae1] POST /internal/admin/clients failed (HTTP $AUTQ_HTTP_CODE)" >&2
    exit 1
  fi

  autq_curl GET "/internal/admin/clients" "$resp_file"
  if [ "$AUTQ_HTTP_CODE" != "200" ]; then
    echo "[ae1] verification GET /internal/admin/clients failed (HTTP $AUTQ_HTTP_CODE)" >&2
    exit 1
  fi
  state="$(inspect_autq_client "$resp_file" "$NEW_CLIENT" exact_rp "$cb_new" "$cb_old")"
  if [ "$state" != "OK_PRESENT" ]; then
    echo "[ae1] verification failed: client '${NEW_CLIENT}' state=$state" >&2
    exit 1
  fi
  echo "[ae1] ok: registered and verified AutQ client '${NEW_CLIENT}' with both callback URIs"
}

cert_matches_domain() {
  local cert="$1"
  local key="$2"
  local domain="$3"
  local san_out

  sudo test -r "$cert" && sudo test -r "$key" || return 1
  san_out="$(sudo openssl x509 -noout -ext subjectAltName -in "$cert" 2>/dev/null || true)"
  san_matches_domain "$san_out" "$domain" || return 1
  sudo openssl x509 -checkend 86400 -noout -in "$cert" >/dev/null 2>&1 || return 1
}

run_ae2() {
  echo "=== AE2: TLS certificate + ${SITE_ENV} ==="
  local cert="/etc/letsencrypt/live/${DOMAIN}/fullchain.pem"
  local key="/etc/letsencrypt/live/${DOMAIN}/privkey.pem"

  if cert_matches_domain "$cert" "$key" "$DOMAIN"; then
    echo "[ae2] ok: valid cert already present for ${DOMAIN}; skipping certbot"
  else
    if [ "$CERT_METHOD" = "dns" ]; then
      cat <<INSTR
[ae2] manual DNS-01 certificate issuance (zero HTTPS gap):
  1. In Cloudflare DNS, add a TXT record for: _acme-challenge.${DOMAIN}
     with the value certbot displays below.
  2. Wait ~30s for DNS propagation before pressing Enter in certbot.
INSTR
      sudo certbot certonly --manual --preferred-challenges dns -d "$DOMAIN" --keep-until-expiring
    else
      sudo certbot certonly --webroot -w /var/www/html -d "$DOMAIN" --non-interactive --agree-tos --keep-until-expiring
    fi
    if ! cert_matches_domain "$cert" "$key" "$DOMAIN"; then
      echo "[ae2] cert verification failed for ${DOMAIN} at ${cert}" >&2
      exit 1
    fi
    echo "[ae2] ok: issued and verified cert for ${DOMAIN}"
  fi

  sudo install -d -o root -g root -m 0750 "$RUMAQ_ENV_DIR"
  local ts env_tmp stat_out
  ts="$(utc_ts)"
  if sudo test -f "$SITE_ENV"; then
    sudo install -o root -g root -m 0600 "$SITE_ENV" "${SITE_ENV}.bak.${ts}"
    echo "[ae2] backed up ${SITE_ENV} -> ${SITE_ENV}.bak.${ts}"
  fi

  env_tmp="$(umask 077 && sudo mktemp -p "$RUMAQ_ENV_DIR" .site.env.tmp.XXXXXX)"
  CLEANUP_FILES+=("$env_tmp")
  sudo chmod 0600 "$env_tmp"
  if sudo test -f "$SITE_ENV"; then
    sudo cp -p "$SITE_ENV" "$env_tmp"
  fi
  run_env_updater "$env_tmp" \
    "RUMAQ_DOMAIN=${DOMAIN}" \
    "RUMAQ_TLS_CERT=${cert}" \
    "RUMAQ_TLS_KEY=${key}"
  sudo install -o root -g root -m 0600 "$env_tmp" "$SITE_ENV"
  sudo rm -f "$env_tmp"

  stat_out="$(sudo stat -c '%U:%G %a' "$SITE_ENV")"
  if [ "$stat_out" != "root:root 600" ]; then
    echo "[ae2] unexpected ownership/mode on ${SITE_ENV}: ${stat_out}" >&2
    exit 1
  fi
  if sudo grep -Eq '^[^#]*=CHANGE_ME' "$SITE_ENV"; then
    echo "[ae2] active CHANGE_ME placeholder still present in ${SITE_ENV}" >&2
    exit 1
  fi
  echo "[ae2] ok: ${SITE_ENV} updated (${stat_out}, zero active CHANGE_ME lines)"
}

run_ae3() {
  echo "=== AE3: manual pre-cutover PostgreSQL backup ==="
  sudo install -d -o root -g root -m 0700 "$BACKUP_DIR"

  local ts dump_path dump_tmp sha_tmp size_bytes toc_count sha256
  ts="$(utc_ts)"
  dump_path="${BACKUP_DIR}/rumaq-pre-cutover-${ts}.dump"
  dump_tmp="$(umask 077 && sudo mktemp -p "$BACKUP_DIR" ".rumaq-pre-cutover-${ts}.tmp.XXXXXX")"
  CLEANUP_FILES+=("$dump_tmp")
  sudo chmod 0600 "$dump_tmp"
  sudo chown root:root "$dump_tmp"

  sudo -u postgres pg_dump -Fc --no-owner --no-acl -d rumaq | sudo tee "$dump_tmp" >/dev/null
  sudo test -s "$dump_tmp" || {
    echo "[ae3] backup file is empty" >&2
    exit 1
  }

  toc_count="$(sudo pg_restore --list "$dump_tmp" | wc -l | tr -d '[:space:]')"
  if [[ ! "$toc_count" =~ ^[1-9][0-9]*$ ]]; then
    echo "[ae3] pg_restore --list verification failed (toc_count=${toc_count})" >&2
    exit 1
  fi

  sha256="$(sudo sha256sum "$dump_tmp" | awk '{print $1}')"
  size_bytes="$(sudo stat -c '%s' "$dump_tmp")"
  sudo mv -f "$dump_tmp" "$dump_path"

  sha_tmp="$(umask 077 && sudo mktemp -p "$BACKUP_DIR" ".rumaq-pre-cutover-${ts}.sha.XXXXXX")"
  CLEANUP_FILES+=("$sha_tmp")
  printf '%s  %s\n' "$sha256" "$(basename "$dump_path")" | sudo tee "$sha_tmp" >/dev/null
  sudo install -o root -g root -m 0600 "$sha_tmp" "${dump_path}.sha256"
  sudo rm -f "$sha_tmp"

  echo "[ae3] ok: path=${dump_path} bytes=${size_bytes} toc_entries=${toc_count} sha256=${sha256}"
}

run_cutover() {
  echo "=== AE7: cutover ${WEB_API_ENV} & restart rumaq-web-api.service ==="
  sudo test -f "$WEB_API_ENV" || {
    echo "[cutover] missing required ${WEB_API_ENV} (refusing to create from scratch)" >&2
    exit 1
  }

  local ts env_tmp stat_out
  ts="$(utc_ts)"
  sudo install -o root -g root -m 0600 "$WEB_API_ENV" "${WEB_API_ENV}.bak.${ts}"
  echo "[cutover] backed up ${WEB_API_ENV} -> ${WEB_API_ENV}.bak.${ts}"

  env_tmp="$(umask 077 && sudo mktemp -p "$RUMAQ_ENV_DIR" .web-api.env.tmp.XXXXXX)"
  CLEANUP_FILES+=("$env_tmp")
  sudo cp -p "$WEB_API_ENV" "$env_tmp"
  run_env_updater "$env_tmp" \
    "RUMAQ_OIDC_CLIENT_ID=${NEW_CLIENT}" \
    "RUMAQ_PUBLIC_ORIGIN=https://${DOMAIN}" \
    "RUMAQ_OIDC_REDIRECT_URI=https://${DOMAIN}/account/callback"
  sudo install -o root -g root -m 0600 "$env_tmp" "$WEB_API_ENV"
  sudo rm -f "$env_tmp"

  stat_out="$(sudo stat -c '%U:%G %a' "$WEB_API_ENV")"
  if [ "$stat_out" != "root:root 600" ]; then
    echo "[cutover] unexpected ownership/mode on ${WEB_API_ENV}: ${stat_out}" >&2
    exit 1
  fi
  echo "[cutover] ok: ${WEB_API_ENV} updated (${stat_out})"

  sudo systemctl restart rumaq-web-api.service

  local ready_file ready_code attempt ready_ok=0
  ready_file="$(mktemp)"
  CLEANUP_FILES+=("$ready_file")
  chmod 0600 "$ready_file"

  for attempt in $(seq 1 30); do
    ready_code="$(curl -sS --max-time 2 -o "$ready_file" -w '%{http_code}' "${RUMAQ_WEB_API_BASE}/readyz" 2>/dev/null || echo "000")"
    if [ "$ready_code" = "200" ] && python3 -c 'import json, sys; d = json.load(open(sys.argv[1], "r", encoding="utf-8")); raise SystemExit(0 if d.get("status") == "ready" else 1)' "$ready_file" 2>/dev/null; then
      ready_ok=1
      break
    fi
    sleep 0.5
  done

  if [ "$ready_ok" != "1" ]; then
    echo "[cutover] /readyz did not become ready within 15s (last HTTP ${ready_code})" >&2
    exit 1
  fi
  echo "[cutover] ok: /readyz ready (attempt ${attempt}/30)"

  local hdr_file signin_code
  hdr_file="$(mktemp)"
  CLEANUP_FILES+=("$hdr_file")
  chmod 0600 "$hdr_file"

  signin_code="$(
    curl -sS --max-time 10 \
      -H "Host: ${DOMAIN}" \
      -H "X-Forwarded-Proto: https" \
      -H "X-Forwarded-Host: ${DOMAIN}" \
      -D "$hdr_file" \
      -o /dev/null \
      -w '%{http_code}' \
      "${RUMAQ_WEB_API_BASE}/account/signin"
  )"
  if [ "$signin_code" != "302" ]; then
    echo "[cutover] /account/signin probe failed (expected HTTP 302, got ${signin_code})" >&2
    exit 1
  fi

  python3 - "$hdr_file" "$NEW_CLIENT" "https://${DOMAIN}/account/callback" <<'PY'
import sys
from urllib.parse import parse_qs, urlsplit

hdr_path, expected_client, expected_redirect = sys.argv[1:4]
location = None
with open(hdr_path, "r", encoding="utf-8", errors="replace") as fh:
    for line in fh:
        if line.lower().startswith("location:"):
            location = line.split(":", 1)[1].strip()
            break

if not location:
    sys.stderr.write("[cutover] /account/signin response missing Location header\n")
    raise SystemExit(1)

params = parse_qs(urlsplit(location).query)
got_clients = params.get("client_id", [])
got_redirects = params.get("redirect_uri", [])
client_ok = got_clients == [expected_client]
redirect_ok = got_redirects == [expected_redirect]

if not client_ok or not redirect_ok:
    sys.stderr.write(
        f"[cutover] /account/signin redirect check failed "
        f"(client_id_match={client_ok} redirect_uri_match={redirect_ok})\n"
    )
    raise SystemExit(1)

print("[cutover] ok: /account/signin 302 (client_id_match=True redirect_uri_match=True)")
PY
}

run_finalize() {
  echo "=== Finalize: revoke '${OLD_CLIENT}', renewal check, doctor.sh ==="
  check_autq_ready

  local resp_file revoke_payload state
  resp_file="$(mktemp)"
  CLEANUP_FILES+=("$resp_file")
  chmod 0600 "$resp_file"

  revoke_payload="$(python3 -c 'import json, sys; print(json.dumps({"client_id": sys.argv[1]}))' "$OLD_CLIENT")"
  autq_curl POST "/internal/admin/clients/revoke" "$resp_file" "$revoke_payload"
  if [ "$AUTQ_HTTP_CODE" = "200" ]; then
    echo "[finalize] ok: revoked AutQ client '${OLD_CLIENT}'"
  elif [ "$AUTQ_HTTP_CODE" = "404" ]; then
    autq_curl GET "/internal/admin/clients" "$resp_file"
    if [ "$AUTQ_HTTP_CODE" != "200" ]; then
      echo "[finalize] GET /internal/admin/clients failed after 404 (HTTP $AUTQ_HTTP_CODE)" >&2
      exit 1
    fi
    state="$(inspect_autq_client "$resp_file" "$OLD_CLIENT" absent_or_revoked)"
    echo "[finalize] ok: AutQ client '${OLD_CLIENT}' already ${state} (idempotent)"
  else
    echo "[finalize] revoke '${OLD_CLIENT}' failed (HTTP $AUTQ_HTTP_CODE)" >&2
    exit 1
  fi

  sudo certbot certonly --webroot -w /var/www/html -d "$DOMAIN" --dry-run --non-interactive --agree-tos
  echo "[finalize] ok: webroot dry-run renewal succeeded for ${DOMAIN}"

  if [ "$SWITCH_WEBROOT_RENEW" = "1" ]; then
    if sudo certbot reconfigure --help >/dev/null 2>&1; then
      sudo certbot reconfigure --cert-name "$DOMAIN" -a webroot -w /var/www/html
      echo "[finalize] ok: reconfigured certbot renewal to webroot for ${DOMAIN}"
    else
      echo "[finalize] note: 'certbot reconfigure' is unavailable in this certbot version; live certs left untouched"
    fi
  fi

  sudo /srv/vps-ops/doctor.sh
}

case "$SUBCOMMAND" in
  pre-merge)
    if [ -z "$STEP" ] || [ "$STEP" = "ae1" ]; then
      run_ae1
    fi
    if [ -z "$STEP" ] || [ "$STEP" = "ae2" ]; then
      run_ae2
    fi
    if [ -z "$STEP" ] || [ "$STEP" = "ae3" ]; then
      run_ae3
    fi
    ;;
  cutover)
    run_cutover
    ;;
  finalize)
    run_finalize
    ;;
esac
REMOTE

remote_args=(
  "$SUBCOMMAND"
  "$DOMAIN"
  "$OLD_DOMAIN"
  "$STEP"
  "$CERT_METHOD"
  "$SWITCH_WEBROOT_RENEW"
)

quoted_remote_args=""
for arg in "${remote_args[@]}"; do
  quoted_remote_args+=" '$arg'"
done

if [ "$PLAN_ONLY" = "1" ]; then
  cat <<PLAN
[v2-cutover-vps] plan-only (no SSH connection, zero VPS mutations):
  host:                 $HOST
  subcommand:           $SUBCOMMAND
  domain:               $DOMAIN
  old_domain:           $OLD_DOMAIN
  step:                 ${STEP:-(all)}
  cert_method:          $CERT_METHOD
  switch_webroot_renew: $SWITCH_WEBROOT_RENEW

SSH execution plan:
  ssh -t -- '$HOST' "s=\"\$(mktemp)\" && chmod 0600 \"\$s\" && trap 'rm -f \"\$s\"' EXIT && printf '%s' '<base64(REMOTE_SCRIPT)>' | base64 -d > \"\$s\" && bash \"\$s\"${quoted_remote_args}"

Remote script (single-quoted literal, positional args \$1..):
---
${REMOTE_SCRIPT}---
PLAN
  exit 0
fi

command -v ssh >/dev/null 2>&1 || die 1 "ssh is required"
command -v base64 >/dev/null 2>&1 || die 1 "base64 is required"

encoded_remote="$(printf '%s' "$REMOTE_SCRIPT" | base64 | tr -d '\n')"
remote_cmd="s=\"\$(mktemp)\" && chmod 0600 \"\$s\" && trap 'rm -f \"\$s\"' EXIT && printf '%s' '${encoded_remote}' | base64 -d > \"\$s\" && bash \"\$s\"${quoted_remote_args}"

ssh -t -- "$HOST" "$remote_cmd"
