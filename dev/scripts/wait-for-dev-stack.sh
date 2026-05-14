#!/usr/bin/env bash
# Wait for Keycloak HTTP readiness, then apply master admin theme (curl on host).
set -uo pipefail

DEV_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DEV_DIR"

PORT="${DEV_PORT:-8888}"
BASE="http://127.0.0.1:${PORT}"

alive() {
  if curl -fsS --connect-timeout 2 --max-time 5 "${BASE}/" >/dev/null 2>&1; then
    return 0
  fi
  curl -fsS --connect-timeout 2 --max-time 5 "${BASE}/" >/dev/null 2>&1
}

echo "[dev] Waiting for Keycloak (${BASE})..."
for i in $(seq 1 120); do
  if alive; then
    echo "[dev] Keycloak is up (~$((i * 2))s)."
    break
  fi
  if [ "$i" -eq 120 ]; then
    echo "[dev] Timeout: Keycloak never became ready on port ${PORT}." >&2
    exit 1
  fi
  sleep 2
done

export DEV_PORT
exec bash "${DEV_DIR}/scripts/apply-master-admin-theme.sh"
