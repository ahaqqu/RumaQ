#!/usr/bin/env bash
set -euo pipefail

# Offline guard for the v2 VPS deploy target (#763: R10, ahaqqu/RumaQ#791).
# No network, no ssh, no credentials: it executes only the argument parser
# and the refusal/dry-run paths of scripts/deploy.sh, and pins the rest.
#
#   1. scripts/deploy.sh: the `server vps` grammar and refusals for removed v1
#      modes and bad combinations (server alone, server <bogus>, server vps
#      <bad>, unknown argument, cloudflare, local, frontend, dry-run).
#   2. scripts/deploy/server-vps.sh refuses to run without the deploy key,
#      before it builds anything; the rollback path refuses too.
#   3. The dry run prints the deploy plan (build, pack, upload, the contract
#      command) and uploads nothing; no key is required.
#   4. deploy.yml: the deploy-vps job is dispatch-only (the `if:` names
#      workflow_dispatch and the arming input), needs: ci, and passes
#      exactly the three v2 secrets — nothing else; no `schedule:` anywhere.
#   5. No key material and no IPv4 literal in the v2 deploy surface; the
#      expected /readyz body template is pinned so RumaQ and ahaqqu/vps
#      cannot drift.
#   6. The new scripts carry the executable bit and the .gitattributes mode.

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
DEPLOY_SH="$ROOT_DIR/scripts/deploy.sh"
VPS_SH="$ROOT_DIR/scripts/deploy/server-vps.sh"
DEPLOY_WF="$ROOT_DIR/.github/workflows/deploy.yml"

failures=0
pass() { printf '  ok    %s\n' "$1"; }
fail() {
  printf '  FAIL  %s (ahaqqu/RumaQ#791)\n' "$1" >&2
  failures=$((failures + 1))
}

# Every invocation of the deploy surface is hermetic: the caller's
# RUMAQ_APP_* variables are unset, so a developer with a deploy key exported
# cannot turn this offline guard into a real build/upload (ahaqqu/RumaQ#791).
hermetic() {
  env -u RUMAQ_APP_DEPLOY_KEY -u RUMAQ_APP_DEPLOY_HOST -u RUMAQ_APP_KNOWN_HOSTS "$@"
}

# expect_refusal <description> <expected-substring> -- <command...>
expect_refusal() {
  local desc="$1" expected="$2"
  shift 2
  if [[ "${1:-}" == "--" ]]; then shift; fi
  local out rc=0
  out="$(hermetic "$@" 2>&1)" || rc=$?
  if [[ $rc -eq 0 ]]; then
    fail "${desc}: expected a non-zero exit, got 0"
  elif grep -qF -- "$expected" <<< "$out"; then
    pass "${desc}"
  else
    fail "${desc}: expected the output to contain '${expected}', got: ${out}"
  fi
}

echo "==> scripts/deploy.sh: the server vps grammar"

expect_refusal "'server' alone refuses" "Unknown target: server" \
  bash "$DEPLOY_SH" server
expect_refusal "'server <bogus>' refuses" "Unknown target: server bogus" \
  bash "$DEPLOY_SH" server bogus
expect_refusal "'server vps cloudflare' refuses" "Unknown combination" \
  bash "$DEPLOY_SH" server vps cloudflare
expect_refusal "a bare unknown argument refuses" "Unknown argument" \
  bash "$DEPLOY_SH" totally-bogus
expect_refusal "legacy 'cloudflare' mode refuses" "Unknown argument: cloudflare" \
  bash "$DEPLOY_SH" cloudflare
expect_refusal "legacy 'local' mode refuses" "Unknown argument: local" \
  bash "$DEPLOY_SH" local
expect_refusal "no arguments refuses" "Usage:" \
  bash "$DEPLOY_SH"

mapfile -t usage_lines < <(grep -F 'Usage: $0' "$DEPLOY_SH")
if ((${#usage_lines[@]} >= 1)); then
  bad_usage=0
  for line in "${usage_lines[@]}"; do
    grep -qF 'server vps' <<< "$line" || bad_usage=1
  done
  if ((bad_usage)); then fail "a usage string does not mention the server vps target"
  else pass "every usage string mentions 'server vps'"; fi
else
  fail "expected at least one usage string in scripts/deploy.sh, found ${#usage_lines[@]}"
fi

echo "==> scripts/deploy/server-vps.sh: refusal and dry run"

# The key refusal runs before any build (the script checks the environment
# first), so these are safe offline and leave no artifacts behind.
expect_refusal "server vps without the deploy key refuses" "RUMAQ_APP_DEPLOY_KEY is not set" \
  bash "$DEPLOY_SH" server vps
expect_refusal "server vps --rollback without the key refuses" "RUMAQ_APP_DEPLOY_KEY is not set" \
  bash "$DEPLOY_SH" server vps --rollback

dry_rc=0
dry_out="$(hermetic bash "$DEPLOY_SH" server vps --dry-run 2>&1)" || dry_rc=$?
if [[ $dry_rc -ne 0 ]]; then
  fail "the dry run must exit 0, got ${dry_rc}"
else
  for needle in "would build" "would pack" "web-dist" "would upload" "vps-deploy rumaq-app" "no deploy key is required"; do
    if grep -qF "$needle" <<< "$dry_out"; then
      pass "dry run prints: ${needle}"
    else
      fail "dry run output lacks: ${needle}"
    fi
  done
  if grep -qE 'Uploading|Building the three' <<< "$dry_out"; then
    fail "the dry run must not build or upload"
  else
    pass "the dry run uploads nothing"
  fi
  # The dry-run plan pins its own order (ahaqqu/RumaQ#791): 'would install:'
  # must precede 'would build:' in the printed plan, mirroring the main()
  # call-order pin. Pipefail-safe like that pin: a zero-match grep reaches
  # the designed fail(), not set -e.
  plan_install_line="$(grep -nF 'would install:' <<< "$dry_out" | cut -d: -f1 | tail -1 || true)"
  plan_build_line="$(grep -nF 'would build:' <<< "$dry_out" | cut -d: -f1 | tail -1 || true)"
  if [[ -n "$plan_install_line" && -n "$plan_build_line" && "$plan_install_line" -lt "$plan_build_line" ]]; then
    pass "the dry-run plan installs (line ${plan_install_line}) before building (line ${plan_build_line})"
  else
    fail "the dry-run plan must list 'would install:' (line ${plan_install_line:-none}) before 'would build:' (line ${plan_build_line:-none})"
  fi
fi

echo "==> scripts/deploy/server-vps.sh: content pins"

pin() { # pin <description> <file> <fixed string>
  # `--`: a needle may begin with a dash (`--target=bun`) and must never read
  # as an option (ahaqqu/RumaQ#791).
  if grep -qF -- "$3" "$2"; then pass "$1"; else fail "$1 (missing: $3)"; fi
}
# pin_re <description> <file> <anchored ERE>
# A fixed-string needle is also satisfied by the prose quoting it (a comment
# or a print_plan line), so deleting the operative line would leave the guard
# green. The pins below anchor to the operative line's leading shape instead:
# a `#` comment's first non-space char is `#` and a plan line starts with
# `echo`, so neither can match `^[[:space:]]*<code-token>...`.
pin_re() {
  if grep -qE -- "$3" "$2"; then pass "$1"; else fail "$1 (missing: $3)"; fi
}
pin "the artifact members are exactly dist+node_modules+migrations+web-dist, hardlinks dereferenced (ahaqqu/RumaQ#1344)" "$VPS_SH" \
  'tar --hard-dereference -czf "$ARTIFACT_FILE" -C "$SERVER_DIR" dist node_modules migrations -C "$WORK/stage" web-dist'
pin_re "the artifact non-regular-entry fast-fail guard (ahaqqu/RumaQ#1344)" "$VPS_SH" \
  '^[[:space:]]*nonregular="\$\(artifact_nonregular_entries "\$ARTIFACT_FILE"\)" \|\| die'
pin "the remote artifact path" "$VPS_SH" \
  'readonly ARTIFACT_REMOTE="/srv/vps-incoming/rumaq-app.tar.gz"'
pin "the stale artifact is removed before the upload" "$VPS_SH" \
  'rm -f ${ARTIFACT_REMOTE}'
pin_re "the deploy contract command (the ssh invocation)" "$VPS_SH" \
  '^[[:space:]]*if ! ssh .*rumaq-vps "sudo -n \$\{VPS_DEPLOY\} \$\{APP\}"'
pin_re "the rollback command (the ssh invocation)" "$VPS_SH" \
  '^[[:space:]]*if ! ssh .*rumaq-vps "sudo -n \$\{VPS_DEPLOY\} \$\{APP\} --rollback"'
pin_re "strict host key checking (the config printf)" "$VPS_SH" \
  "^[[:space:]]*printf '  StrictHostKeyChecking yes"
pin_re "IdentitiesOnly yes (the config printf)" "$VPS_SH" \
  "^[[:space:]]*printf '  IdentitiesOnly yes"
pin_re "UserKnownHostsFile (the config printf)" "$VPS_SH" \
  "^[[:space:]]*printf '  UserKnownHostsFile"
pin_re "BatchMode=yes (the SSH_OPTS assignment)" "$VPS_SH" \
  '^[[:space:]]*SSH_OPTS=.*-o BatchMode=yes'
pin "the key file is created 0600" "$VPS_SH" 'chmod 600'
pin "the temp files are trapped" "$VPS_SH" "trap 'rm -rf \"\$WORK\"' EXIT"
pin_re "the production install (the subshell invocation)" "$VPS_SH" \
  '^[[:space:]]*\(cd "\$SERVER_DIR" && bun install --frozen-lockfile --production'
pin_re "the bundle target is bun (the bun build invocation)" "$VPS_SH" \
  '^[[:space:]]*bun build --target=bun'
pin "the devDep leak check" "$VPS_SH" 'node_modules/@types/bun'
pin_re "the web install (the subshell invocation)" "$VPS_SH" \
  '^[[:space:]]*\(cd "\$WEB_DIR" && bun install --frozen-lockfile'
pin_re "the web build (the subshell invocation)" "$VPS_SH" \
  '^[[:space:]]*\(cd "\$WEB_DIR" && bun run build'
pin "the web client output check" "$VPS_SH" 'dist/client/index.html'
pin "the web SSR output check" "$VPS_SH" 'dist/ssr/entry-server.js'
pin "the web/dist node_modules leak check" "$VPS_SH" 'dist/node_modules'
if grep -qE 'tar .*web/node_modules' "$VPS_SH"; then
  fail "scripts/deploy/server-vps.sh must never pass web/node_modules to tar"
else
  pass "web/node_modules is never passed to tar"
fi
pin "the expected /readyz body template" "$VPS_SH" \
  '{"status":"ready","checks":{"database":true,"privileges":true,"migrations":{"artifactHead":"%s","databaseHead":"%s","ahead":false,"behind":false}}}'

# The order pin (ahaqqu/RumaQ#791): inside main() the production install must
# precede the bundle build — the bundles resolve dependencies from
# server/node_modules (e.g. the bundled @aws-sdk/client-s3), which only the
# install creates on a fresh CI checkout. main()'s body is extracted once and
# only that is grepped, so a bare call in a helper after main() cannot
# satisfy the pin. The bare call lines are compared, not the function
# definitions: the `$` anchor matches the call (`  install_production_deps`)
# and excludes `install_production_deps() {`. Both pipelines end in
# `|| true`: under `set -euo pipefail` a zero-match grep would abort the
# guard before the designed fail() diagnostic.
main_body="$(awk '/^main\(\) \{/{inside=1} inside{print} inside&&/^\}/{exit}' "$VPS_SH")"
install_line="$(grep -nE '^[[:space:]]*install_production_deps$' <<< "$main_body" | cut -d: -f1 | tail -1 || true)"
build_line="$(grep -nE '^[[:space:]]*build_bundles$' <<< "$main_body" | cut -d: -f1 | tail -1 || true)"
build_web_line="$(grep -nE '^[[:space:]]*build_web$' <<< "$main_body" | cut -d: -f1 | tail -1 || true)"
pack_line="$(grep -nE '^[[:space:]]*pack_artifact$' <<< "$main_body" | cut -d: -f1 | tail -1 || true)"
if [[ -n "$install_line" && -n "$build_line" && -n "$build_web_line" && -n "$pack_line" && "$install_line" -lt "$build_line" && "$build_line" -lt "$build_web_line" && "$build_web_line" -lt "$pack_line" ]]; then
  pass "main() runs install_production_deps (${install_line}) < build_bundles (${build_line}) < build_web (${build_web_line}) < pack_artifact (${pack_line})"
else
  fail "main() must call install_production_deps (${install_line:-none}) < build_bundles (${build_line:-none}) < build_web (${build_web_line:-none}) < pack_artifact (${pack_line:-none})"
fi

echo "==> .github/workflows/deploy.yml: the dispatch-only gate"

job_block="$(awk '
  /^  deploy-vps:/ { in_job = 1 }
  in_job && /^  [a-zA-Z-]+:/ && !/^  deploy-vps:/ { exit }
  in_job { print }
' "$DEPLOY_WF")"
if [[ -z "$job_block" ]]; then
  fail "no deploy-vps job found"
else
  pass "the deploy-vps job exists"
  if grep -qF "if: github.event_name == 'workflow_dispatch' && inputs.confirm == 'rumaq-app'" <<< "$job_block"; then
    pass "the job runs only on an armed workflow_dispatch"
  else
    fail "the job's if: must be github.event_name == 'workflow_dispatch' && inputs.confirm == 'rumaq-app'"
  fi
  if grep -qE '^    needs: ci$' <<< "$job_block"; then
    pass "the job needs: ci"
  else
    fail "the job must declare needs: ci"
  fi
  actual_secrets="$(grep -oE 'secrets\.[A-Z_]+' <<< "$job_block" | sort -u | tr '\n' ' ' | sed 's/ $//')"
  expected_secrets="secrets.RUMAQ_APP_DEPLOY_HOST secrets.RUMAQ_APP_DEPLOY_KEY secrets.RUMAQ_APP_KNOWN_HOSTS"
  if [[ "$actual_secrets" == "$expected_secrets" ]]; then
    pass "the job passes exactly the three v2 secrets"
  else
    fail "the job's secrets must be exactly [${expected_secrets}], got [${actual_secrets}]"
  fi
fi

# A YAML key only: an explanatory comment may name `schedule:` in prose
# (the deploy-vps job's comment does) without gaining the trigger.
if grep -qE '^[[:space:]]*schedule:' "$DEPLOY_WF"; then
  fail "deploy.yml must never gain a schedule trigger"
else
  pass "no schedule: in deploy.yml"
fi

echo "==> tracked files: no key material, no host address"

if git -C "$ROOT_DIR" grep -I -l -E 'BEGIN (OPENSSH|RSA|EC|DSA) PRIVATE KEY' >/dev/null 2>&1; then
  fail "a tracked file contains a private-key block"
else
  pass "no private-key block in any tracked file"
fi

if grep -qE '[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}' "$VPS_SH"; then
  fail "scripts/deploy/server-vps.sh contains an IPv4 literal (the host lives in a secret)"
else
  pass "no IPv4 literal in the v2 deploy script"
fi

echo "==> executable bits and .gitattributes"

for f in "$VPS_SH" "$0"; do
  if [[ -x "$f" ]]; then pass "${f#"$ROOT_DIR"/} is executable"
  else fail "${f#"$ROOT_DIR"/} must be executable (git update-index --chmod=+x)"; fi
  mode_line="$(git -C "$ROOT_DIR" check-attr mode -- "${f#"$ROOT_DIR"/}")"
  if [[ "$mode_line" == *'mode: 755'* ]]; then pass "${f#"$ROOT_DIR"/} is .gitattributes mode=755"
  else fail "${f#"$ROOT_DIR"/} must be covered by .gitattributes mode=755"; fi
done

echo ""
if ((failures > 0)); then
  echo "deploy-vps: FAILED — ${failures} assertion(s) violated (ahaqqu/RumaQ#791)." >&2
  exit 1
fi
echo "deploy-vps: OK — the v2 deploy target is manual-only, key-gated and secret-clean."
