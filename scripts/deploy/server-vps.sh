#!/usr/bin/env bash
set -euo pipefail

# ============================================================
# RumaQ v2 server deploy — the VPS target (#763: R10, #791).
# Invoked only by scripts/deploy.sh (`./scripts/deploy.sh server
# vps [--dry-run|--rollback]`); never run directly. Manual-only
# in Phase 2: the dispatch-only deploy-vps job in
# .github/workflows/deploy.yml is the only caller with the key.
#
# Installs the production dependency tree, builds the four
# entrypoint bundles and the v2 web client + SSR bundle, packs one
# artifact (dist/ + node_modules/ + migrations/ + web-dist/, hardlinks
# dereferenced — ahaqqu/RumaQ#1344), uploads
# it as rumaq-app-deploy and runs the deploy contract owned by ahaqqu/vps:
#     sudo -n /usr/local/sbin/vps-deploy rumaq-app
# which swaps the tree to /srv/rumaq-app, runs rumaq-migrate.service
# before the restart (the app units' Requires=/After=), restarts the
# two app units and proves the deploy with
# rumaq-app-selfcheck.service (loopback GET /readyz). This script
# performs no host work itself: no units, no env files, no nginx.
#
# Scope note: a real run installs the production dependency tree in
# server/ (devDependencies pruned) — that is CI's path. A local run
# prunes the checkout the same way: re-run `bun install` afterwards.
#
# Logging rule: never print the key, the key file path, or the host
# address. ssh/scp stderr is redacted through redact_err so a
# connection failure cannot leak the host into the log.
# ============================================================

readonly APP="rumaq-app"
readonly ARTIFACT_REMOTE="/srv/vps-incoming/rumaq-app.tar.gz"
readonly VPS_DEPLOY="/usr/local/sbin/vps-deploy"
readonly TARGET_DIR="/srv/rumaq-app"
readonly MAX_ARTIFACT_BYTES=268435456 # 256 MiB; the vps contract's max_bytes must be >= this
readonly KEY_VAR="RUMAQ_APP_DEPLOY_KEY"
readonly HOST_VAR="RUMAQ_APP_DEPLOY_HOST"
readonly KNOWN_HOSTS_VAR="RUMAQ_APP_KNOWN_HOSTS"
# Dependency packages stay external to the bundles (the artifact ships
# node_modules); anything new added to server/package.json joins this
# list in the same pull request or is bundled (which also works — the
# artifact carries node_modules regardless).
readonly EXTERNALS=(valibot hono postgres hono-openapi @hono/standard-validator)

DRY_RUN="${DRY_RUN:-false}"
ROLLBACK="${ROLLBACK:-false}"
# The transient deploy key file, set by setup_ssh; redact_err keeps its
# path out of the log (the logging rule above).
KEY_PATH=""

# Two levels up: this script lives in scripts/deploy/, so `..` would
# resolve to scripts/ and every build/install/pack step would fail.
ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
SERVER_DIR="$ROOT_DIR/server"
WEB_DIR="$ROOT_DIR/web"
WORK="$(mktemp -d)"
ARTIFACT_FILE="$WORK/rumaq-app.tar.gz"
trap 'rm -rf "$WORK"' EXIT

log() { echo -e "==> $1"; }
ok() { echo -e "  ok  $1"; }
die() { echo "Error: $1" >&2; exit 1; }

require_cmd() {
  if ! command -v "$1" &> /dev/null; then
    die "$1 is not installed. $2"
  fi
}

redact_err() {
  # ssh/scp failure messages name the host and can name the transient key
  # file (OpenSSH's `Load key '<path>'`); the log must not carry either.
  local line
  while IFS= read -r line; do
    line="${line//"${!HOST_VAR}"/<rumaq-vps-host>}"
    if [[ -n "$KEY_PATH" ]]; then
      line="${line//"$KEY_PATH"/<rumaq-deploy-key>}"
    fi
    printf '%s\n' "$line"
  done
}

migrations_head() {
  ls "$SERVER_DIR/migrations" | sort | tail -1
}

expected_readyz_body() {
  # The byte-for-byte 200 body /readyz serves when healthy (F4): the head
  # appears twice, ahead=false, behind=false. The host-side self-check unit
  # (rumaq-app-selfcheck.service, ahaqqu/vps V4) builds the same body from
  # the deployed tree and compares exactly.
  local head
  head="$(migrations_head)"
  printf '{"status":"ready","checks":{"database":true,"privileges":true,"migrations":{"artifactHead":"%s","databaseHead":"%s","ahead":false,"behind":false}}}' "$head" "$head"
}

check_deploy_env() {
  if [[ -z ${!KEY_VAR:-} ]]; then
    die "${KEY_VAR} is not set — the v2 deploy needs the rumaq-app-deploy key."
  fi
  if [[ -z ${!HOST_VAR:-} || -z ${!KNOWN_HOSTS_VAR:-} ]]; then
    die "${HOST_VAR} and ${KNOWN_HOSTS_VAR} must both be set."
  fi
}

setup_ssh() {
  check_deploy_env
  local ssh_dir="$WORK/ssh"
  KEY_PATH="$ssh_dir/deploy_key"
  mkdir -m 0700 "$ssh_dir"
  printf '%s\n' "${!KEY_VAR}" > "$ssh_dir/deploy_key"
  chmod 600 "$ssh_dir/deploy_key"
  printf '%s\n' "${!KNOWN_HOSTS_VAR}" > "$ssh_dir/known_hosts"
  {
    printf 'Host rumaq-vps\n'
    printf '  HostName %s\n' "${!HOST_VAR}"
    printf '  User rumaq-app-deploy\n'
    printf '  IdentityFile %s\n' "$ssh_dir/deploy_key"
    printf '  IdentitiesOnly yes\n'
    printf '  StrictHostKeyChecking yes\n'
    printf '  UserKnownHostsFile %s\n' "$ssh_dir/known_hosts"
    printf '  LogLevel ERROR\n'
  } > "$ssh_dir/config"
  SSH_OPTS=(-F "$ssh_dir/config" -o BatchMode=yes)
}

build_bundles() {
  log "Building the four entrypoint bundles (bun $(bun --version))..."
  local ext=() p entry
  for p in "${EXTERNALS[@]}"; do ext+=(--external "$p"); done
  mkdir -p "$SERVER_DIR/dist"
  for entry in web-api worker migrate admin-role; do
    # --target=bun: the output runs under the host's /usr/bin/bun (the units'
    # ExecStart). The dependency packages stay external so runtime imports
    # resolve from the artifact's node_modules next to WorkingDirectory.
    bun build --target=bun "${ext[@]}" \
      --outfile "$SERVER_DIR/dist/${entry}.js" \
      "$SERVER_DIR/src/entrypoints/${entry}/main.ts" > /dev/null
    ok "dist/${entry}.js"
  done
}

install_production_deps() {
  log "Installing the production dependency tree (server/node_modules)..."
  (cd "$SERVER_DIR" && bun install --frozen-lockfile --production > /dev/null)
  # devDependency roots must be absent from the artifact's tree.
  if [[ -e "$SERVER_DIR/node_modules/@types/bun" || -e "$SERVER_DIR/node_modules/@babel" ]]; then
    die "the production install leaked devDependencies into server/node_modules"
  fi
  ok "server/node_modules (production only)"
}

build_web() {
  log "Building the v2 web client + SSR bundle (web/dist)..."
  (cd "$WEB_DIR" && bun install --frozen-lockfile > /dev/null)
  (cd "$WEB_DIR" && bun run build > /dev/null)
  if [[ ! -f "$WEB_DIR/dist/client/index.html" || ! -f "$WEB_DIR/dist/ssr/entry-server.js" ]]; then
    die "web build did not produce dist/client/index.html and dist/ssr/entry-server.js"
  fi
  if [[ -e "$WEB_DIR/dist/node_modules" ]]; then
    die "web/dist must not contain node_modules"
  fi
  ok "web/dist (client + SSR, zero web/node_modules)"
}

# The artifact members the vps contract (ahaqqu/vps vps-deploy) would refuse,
# one `tar -tvzf` line each. The contract allows only regular files and
# directories: the verbose listing starts with the member type, so anything
# not starting with `-` (file) or `d` (directory) — a hardlink (`h`), symlink
# (`l`), device or fifo — dies on the VPS after the upload already happened.
# Printed so the pack step can fail first, with the offenders named (#1344).
artifact_nonregular_entries() {
  tar -tvzf "$1" | awk 'substr($0, 1, 1) !~ /^[-d]/ { print }'
}

pack_artifact() {
  log "Packing the artifact (dist + node_modules + migrations + web-dist)..."
  mkdir -p "$WORK/stage"
  cp -R "$WEB_DIR/dist" "$WORK/stage/web-dist"
  # --hard-dereference: bun links warm global-cache entries into
  # server/node_modules as hardlinks (ahaqqu/RumaQ#1344) and plain tar
  # records every second occurrence as a non-regular `h` member, which the
  # vps contract refuses — the warm-cache deploys all failed on it. Storing
  # each link's content as a regular member fixes that at the pack boundary.
  # Symlinks stay symlinks on purpose: dereferencing one would resolve it
  # outside the tree (an absolute link would copy a runner file into the
  # artifact); the guard below refuses them instead.
  tar --hard-dereference -czf "$ARTIFACT_FILE" -C "$SERVER_DIR" dist node_modules migrations -C "$WORK/stage" web-dist
  local size
  size=$(stat -c '%s' "$ARTIFACT_FILE")
  if (( size > MAX_ARTIFACT_BYTES )); then
    die "the artifact is ${size} bytes, over the ${MAX_ARTIFACT_BYTES}-byte cap"
  fi
  # Fast-fail before the upload: die here with the offenders listed instead
  # of on the remote check with the artifact already shipped (#1344).
  local nonregular
  nonregular="$(artifact_nonregular_entries "$ARTIFACT_FILE")" || die "the artifact listing is unreadable"
  if [[ -n $nonregular ]]; then
    log "Non-regular artifact entries (only files and directories are allowed):"
    head -n 10 <<< "$nonregular"
    local total
    total="$(wc -l <<< "$nonregular")"
    if (( total > 10 )); then
      echo "  ... and $(( total - 10 )) more"
    fi
    die "the artifact has ${total} non-regular entries — see the list above"
  fi
  ok "rumaq-app.tar.gz (${size} bytes; migrations head: $(migrations_head))"
}

upload_artifact() {
  log "Uploading the artifact as rumaq-app-deploy..."
  # The contract rejects an artifact owned by another deploy identity, and a
  # stale file can make scp skip on identical size/mtime — remove it first
  # (the autq precedent, hit in practice on 2026-11-15).
  ssh "${SSH_OPTS[@]}" rumaq-vps "rm -f ${ARTIFACT_REMOTE}" 2> >(redact_err >&2)
  scp "${SSH_OPTS[@]}" "$ARTIFACT_FILE" "rumaq-vps:${ARTIFACT_REMOTE}" 2> >(redact_err >&2)
  ok "artifact uploaded to ${ARTIFACT_REMOTE}"
}

run_deploy_contract() {
  log "Running the v2 deploy contract (swap to ${TARGET_DIR}, migrate before restart, self-check)..."
  if ! ssh "${SSH_OPTS[@]}" rumaq-vps "sudo -n ${VPS_DEPLOY} ${APP}" 2> >(redact_err >&2); then
    die "the deploy contract failed — the contract rolls itself back; see the redacted output above"
  fi
  ok "deploy contract finished; self-check passed (rumaq-app-selfcheck.service, loopback /readyz)"
  ok "expected /readyz 200 body: $(expected_readyz_body)"
}

run_rollback() {
  log "Rolling back to the previous tree (${VPS_DEPLOY} ${APP} --rollback)..."
  if ! ssh "${SSH_OPTS[@]}" rumaq-vps "sudo -n ${VPS_DEPLOY} ${APP} --rollback" 2> >(redact_err >&2); then
    die "the rollback failed — see the redacted output above"
  fi
  ok "rollback finished; the self-check passed on the previous tree"
}

print_plan() {
  log "v2 server VPS deploy — dry run (nothing is built, packed or uploaded)"
  echo "  would install: the production dependency tree (server/node_modules, bun install --frozen-lockfile --production)"
  echo "  would build:   dist/{web-api,worker,migrate,admin-role}.js + web-dist/{client,ssr} (bun build --target=bun + web build)"
  echo "  would pack:    dist + node_modules + migrations + web-dist -> rumaq-app.tar.gz (cap ${MAX_ARTIFACT_BYTES} bytes)"
  echo "  would upload:  ${ARTIFACT_REMOTE} as rumaq-app-deploy (scp, StrictHostKeyChecking yes)"
  echo "  would run:     sudo -n ${VPS_DEPLOY} ${APP} (tree swap to ${TARGET_DIR}, rumaq-migrate.service before the restart, self-check rumaq-app-selfcheck.service)"
  echo "  dry run: no deploy key is required and no network is used."
}

print_rollback_plan() {
  log "v2 server VPS rollback — dry run (nothing is uploaded or run)"
  echo "  would run: sudo -n ${VPS_DEPLOY} ${APP} --rollback (restores the previous tree, restarts the app units, runs the self-check)"
  echo "  dry run: no deploy key is required and no network is used."
}

# ------------------------------------------------------------------
# Main
# ------------------------------------------------------------------
main() {
  require_cmd bun "Install Bun (https://bun.sh)."
  require_cmd ssh "Install OpenSSH (openssh-client)."
  if $ROLLBACK; then
    if $DRY_RUN; then
      print_rollback_plan
      return 0
    fi
    setup_ssh
    run_rollback
    return 0
  fi
  if $DRY_RUN; then
    print_plan
    return 0
  fi
  setup_ssh
  if [[ ! -d "$SERVER_DIR/src/entrypoints" || ! -d "$WEB_DIR/src" ]]; then
    die "server/src/entrypoints or web/src is missing — run from a full checkout"
  fi
  install_production_deps
  build_bundles
  build_web
  pack_artifact
  upload_artifact
  run_deploy_contract
  log "v2 server deploy complete."
}

main
