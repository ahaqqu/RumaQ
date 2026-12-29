#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ANDROID_DIR="$ROOT_DIR/android"

usage() {
  cat <<'EOF'
Usage: ./scripts/build-android.sh <command> [args...]

Commands:
  check                        Run JVM unit tests (:app:testDebugUnitTest) and Android Lint (:app:lintDebug)
  debug                        Build debug APK (:app:assembleDebug)
  release                      Build signed release AAB (:app:bundleRelease)
  verify-assetlinks [base_url] Verify /.well-known/assetlinks.json schema and SHA-256 fingerprints
                               (default base_url: https://rumaq.ahaqqu.com)
EOF
}

run_gradle() {
  if [[ ! -d "$ANDROID_DIR" ]]; then
    echo "error: android project directory not found at $ANDROID_DIR" >&2
    exit 1
  fi

  local -a gradle_args=("-p" "$ANDROID_DIR" "--no-daemon")
  if [[ -n "${ANDROID_VERSION_CODE:-}" ]]; then
    gradle_args+=("-PversionCode=${ANDROID_VERSION_CODE}")
  fi
  if [[ -n "${ANDROID_VERSION_NAME:-}" ]]; then
    gradle_args+=("-PversionName=${ANDROID_VERSION_NAME}")
  fi

  if [[ -x "$ANDROID_DIR/gradlew" && -f "$ANDROID_DIR/gradle/wrapper/gradle-wrapper.jar" ]]; then
    "$ANDROID_DIR/gradlew" "${gradle_args[@]}" "$@"
  elif command -v gradle >/dev/null 2>&1; then
    gradle "${gradle_args[@]}" "$@"
  else
    cat >&2 <<'EOF'
error: neither an executable android/gradlew (with gradle-wrapper.jar) nor a system 'gradle' binary was found.

To build or test the Android TWA locally:
  1. Install JDK 17, Android SDK (platform 36 / build-tools 35.0.0), and Gradle 8.11.1.
  2. Or push your branch and let GitHub Actions (.github/workflows/android.yml) run the Android build.
EOF
    exit 1
  fi
}

_ASSETLINKS_TMP_DIR=""

cleanup_assetlinks_tmp() {
  if [[ -n "$_ASSETLINKS_TMP_DIR" ]]; then
    rm -rf "$_ASSETLINKS_TMP_DIR"
    _ASSETLINKS_TMP_DIR=""
  fi
}

verify_assetlinks() {
  local base_url="${1:-https://rumaq.ahaqqu.com}"
  base_url="${base_url%/}"
  if [[ ! "$base_url" =~ ^https?:// ]]; then
    echo "error: base_url must start with https:// or http:// (got: $base_url)" >&2
    exit 1
  fi
  local url="${base_url}/.well-known/assetlinks.json"

  _ASSETLINKS_TMP_DIR="$(mktemp -d)"
  trap cleanup_assetlinks_tmp EXIT RETURN

  local headers_file="$_ASSETLINKS_TMP_DIR/headers.txt"
  local body_file="$_ASSETLINKS_TMP_DIR/body.json"

  echo "==> Probing $url"
  if ! curl -fsSL --connect-timeout 10 --max-time 20 --max-redirs 0 -D "$headers_file" -o "$body_file" "$url"; then
    echo "error: failed to fetch $url (expected HTTP 200 with no redirects)" >&2
    exit 1
  fi

  local status_line
  status_line="$(head -n 1 "$headers_file" | tr -d '\r')"
  if ! printf '%s' "$status_line" | grep -qE '^HTTP/[0-9.]+ 200( |$)'; then
    echo "error: expected HTTP 200 from $url, got: $status_line" >&2
    exit 1
  fi

  local content_type
  content_type="$(grep -i '^content-type:' "$headers_file" | head -n 1 | tr -d '\r' || true)"
  if ! printf '%s' "$content_type" | grep -qi 'application/json'; then
    echo "error: expected Content-Type application/json from $url, got: ${content_type:-<missing>}" >&2
    exit 1
  fi

  if command -v bun >/dev/null 2>&1; then
    bun -e '
      const fs = require("node:fs");
      const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
      if (!Array.isArray(data) || data.length === 0) {
        throw new Error("assetlinks.json must be a non-empty JSON array");
      }
      const fpRe = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;
      const match = data.find((entry) =>
        Array.isArray(entry?.relation) &&
        entry.relation.includes("delegate_permission/common.handle_all_urls") &&
        entry?.target?.namespace === "android_app" &&
        entry?.target?.package_name === "com.ahaqqu.rumaq" &&
        Array.isArray(entry?.target?.sha256_cert_fingerprints) &&
        entry.target.sha256_cert_fingerprints.length > 0 &&
        entry.target.sha256_cert_fingerprints.every((fp) => typeof fp === "string" && fpRe.test(fp))
      );
      if (!match) {
        throw new Error("assetlinks.json does not contain a valid com.ahaqqu.rumaq handle_all_urls statement with colon-hex SHA-256 fingerprints");
      }
      console.log(`ok: verified ${match.target.package_name} (${match.target.sha256_cert_fingerprints.length} fingerprint(s))`);
    ' "$body_file"
  elif command -v python3 >/dev/null 2>&1; then
    python3 - "$body_file" <<'PY'
import json
import re
import sys

with open(sys.argv[1], "r", encoding="utf-8") as fh:
    data = json.load(fh)

if not isinstance(data, list) or not data:
    raise SystemExit("error: assetlinks.json must be a non-empty JSON array")

fp_re = re.compile(r"^([0-9A-F]{2}:){31}[0-9A-F]{2}$")
for entry in data:
    if not isinstance(entry, dict):
        continue
    relations = entry.get("relation")
    target = entry.get("target")
    if not isinstance(relations, list) or "delegate_permission/common.handle_all_urls" not in relations:
        continue
    if not isinstance(target, dict):
        continue
    if target.get("namespace") != "android_app" or target.get("package_name") != "com.ahaqqu.rumaq":
        continue
    fps = target.get("sha256_cert_fingerprints")
    if isinstance(fps, list) and fps and all(isinstance(fp, str) and fp_re.match(fp) for fp in fps):
        print(f"ok: verified {target['package_name']} ({len(fps)} fingerprint(s))")
        sys.exit(0)

raise SystemExit(
    "error: assetlinks.json does not contain a valid com.ahaqqu.rumaq handle_all_urls statement with colon-hex SHA-256 fingerprints"
)
PY
  else
    echo "error: neither 'bun' nor 'python3' is available to validate $url" >&2
    exit 1
  fi
}

cmd="${1:-}"
shift || true

case "$cmd" in
  check)
    run_gradle :app:testDebugUnitTest :app:lintDebug "$@"
    ;;
  debug)
    run_gradle :app:assembleDebug "$@"
    echo "==> Debug APK: $ANDROID_DIR/app/build/outputs/apk/debug/app-debug.apk"
    ;;
  release)
    run_gradle :app:bundleRelease "$@"
    echo "==> Release AAB: $ANDROID_DIR/app/build/outputs/bundle/release/app-release.aab"
    ;;
  verify-assetlinks)
    verify_assetlinks "${1:-}"
    ;;
  *)
    usage >&2
    exit 1
    ;;
esac
