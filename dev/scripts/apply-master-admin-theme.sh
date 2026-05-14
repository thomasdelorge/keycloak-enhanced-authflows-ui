#!/usr/bin/env bash
# Set master realm adminTheme via Admin REST (curl). Requires python3 for JSON handling.
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
if [ -f "${REPO_ROOT}/.env" ]; then
  set -a
  # shellcheck disable=SC1090
  source "${REPO_ROOT}/.env"
  set +a
fi

PORT="${DEV_PORT:-8888}"
BASE="${KEYCLOAK_BASE_URL:-http://127.0.0.1:${PORT}}"
USER="${KC_BOOTSTRAP_ADMIN_USERNAME:-admin}"
PASS="${KC_BOOTSTRAP_ADMIN_PASSWORD:-admin}"

fetch_token() {
  curl -sS --connect-timeout 3 --max-time 15 -X POST "${BASE}/realms/master/protocol/openid-connect/token" \
    -H "Content-Type: application/x-www-form-urlencoded" \
    -d "grant_type=password&client_id=admin-cli&username=${USER}&password=${PASS}"
}

merge_theme() {
  python3 -c 'import json,sys; r=json.load(sys.stdin); r["adminTheme"]="enhanced-authflows"; print(json.dumps(r))'
}

echo "[dev] Applying adminTheme=enhanced-authflows on realm master (${BASE})..."
for _ in $(seq 1 90); do
  body="$(fetch_token 2>/dev/null || true)"
  token="$(printf '%s' "$body" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("access_token") or "")' 2>/dev/null || true)"
  if [ -z "$token" ]; then
    sleep 2
    continue
  fi
  realm_json="$(curl -sS --connect-timeout 3 --max-time 15 -H "Authorization: Bearer ${token}" "${BASE}/admin/realms/master" 2>/dev/null || true)"
  if [ -z "$realm_json" ]; then
    sleep 2
    continue
  fi
  merged="$(printf '%s' "$realm_json" | merge_theme 2>/dev/null || true)"
  if [ -z "$merged" ]; then
    sleep 2
    continue
  fi
  if curl -fsS --connect-timeout 3 --max-time 30 -X PUT "${BASE}/admin/realms/master" \
    -H "Authorization: Bearer ${token}" \
    -H "Content-Type: application/json" \
    -d "$merged" >/dev/null 2>&1; then
    echo "[dev] master adminTheme -> enhanced-authflows"
    exit 0
  fi
  sleep 2
done

echo "[dev] ERROR: could not set adminTheme (Keycloak Admin API unreachable or bad credentials?)" >&2
exit 1
