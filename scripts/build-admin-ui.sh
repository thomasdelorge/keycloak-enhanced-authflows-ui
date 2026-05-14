#!/usr/bin/env bash
# Build the Keycloak admin UI theme bundle (local + CI).
# Requires: git, Node 22+, pnpm (enable with: corepack enable && corepack prepare pnpm@10.33.2 --activate).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

THEME_NAME="${KEYCLOAK_THEME_NAME:-enhanced-authflows}"
# "latest" matches Quay image naming; upstream git has no "latest" tag, resolve to newest N.N.N.
KEYCLOAK_TAG="${KEYCLOAK_TAG:-latest}"
KEYCLOAK_ROOT="${KEYCLOAK_ROOT:-$REPO_ROOT/.cache/keycloak-js/$KEYCLOAK_TAG}"

resolve_keycloak_git_tag() {
  local requested="$1"
  if [[ "$requested" == "latest" ]]; then
    if ! command -v git >/dev/null 2>&1; then
      echo "[build] ERROR: git is required to resolve KEYCLOAK_TAG=latest" >&2
      exit 1
    fi
    local resolved
    resolved="$(
      git ls-remote --tags --refs https://github.com/keycloak/keycloak.git 2>/dev/null \
        | awk -F'\t' '{print $2}' \
        | sed 's|refs/tags/||' \
        | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' \
        | sort -V | tail -n1
    )"
    if [[ -z "$resolved" ]]; then
      echo "[build] ERROR: could not resolve KEYCLOAK_TAG=latest from keycloak/keycloak tags" >&2
      exit 1
    fi
    echo "$resolved"
  else
    echo "$requested"
  fi
}

KEYCLOAK_REF="$(resolve_keycloak_git_tag "$KEYCLOAK_TAG")"

if [[ -d /overrides/src ]]; then
  OVERRIDE_SRC="/overrides/src"
else
  OVERRIDE_SRC="$REPO_ROOT/themes/src/main/resources/theme/enhanced-authflows/admin-ui-override/overrides/src"
fi

if [[ -n "${OUTPUT_DIR:-}" ]]; then
  OUT="$OUTPUT_DIR"
elif [[ -d /out ]]; then
  OUT="/out"
else
  OUT="$REPO_ROOT/themes/src/main/resources/theme/enhanced-authflows/admin"
fi

# Sparse checkout keeps only js/ in the working tree (pnpm workspace + admin-ui). Saves a lot of disk vs full repo.
# Set KEYCLOAK_SPARSE_JS=0 to force the old behaviour (full shallow tree).
KEYCLOAK_SPARSE_JS="${KEYCLOAK_SPARSE_JS:-1}"

keycloak_clone_into() {
  local dest="$1" ref="$2"
  rm -rf "$dest"
  mkdir -p "$(dirname "$dest")"

  clone_shallow_full() {
    echo "[build] Shallow clone (full tree) Keycloak ${ref} -> ${dest}"
    git clone --depth 1 --branch "$ref" https://github.com/keycloak/keycloak.git "$dest"
  }

  if [[ "$KEYCLOAK_SPARSE_JS" != "1" ]]; then
    clone_shallow_full
    return
  fi

  echo "[build] Shallow clone + sparse checkout (js/ only) Keycloak ${ref} -> ${dest}"
  if ! git clone --filter=blob:none --no-checkout --depth 1 -b "$ref" \
    https://github.com/keycloak/keycloak.git "$dest" 2>/dev/null; then
    echo "[build] WARN: sparse clone step failed; falling back to full shallow clone" >&2
    clone_shallow_full
    return
  fi
  if ! git -C "$dest" sparse-checkout init --cone 2>/dev/null; then
    echo "[build] WARN: sparse-checkout init failed; falling back to full shallow clone" >&2
    rm -rf "$dest"
    clone_shallow_full
    return
  fi
  if ! git -C "$dest" sparse-checkout set js 2>/dev/null; then
    echo "[build] WARN: sparse-checkout set js failed; falling back to full shallow clone" >&2
    rm -rf "$dest"
    clone_shallow_full
    return
  fi
  if ! git -C "$dest" checkout --force "$ref" 2>/dev/null; then
    echo "[build] WARN: checkout after sparse failed; falling back to full shallow clone" >&2
    rm -rf "$dest"
    clone_shallow_full
    return
  fi
}

marker="$KEYCLOAK_ROOT/.enhanced-authflows-keycloak-tag"
if [[ ! -f "$marker" ]] || [[ "$(cat "$marker")" != "$KEYCLOAK_REF" ]] || [[ ! -d "$KEYCLOAK_ROOT/js/apps/admin-ui" ]]; then
  echo "[build] Fetch Keycloak ${KEYCLOAK_REF} (KEYCLOAK_TAG=${KEYCLOAK_TAG}, KEYCLOAK_SPARSE_JS=${KEYCLOAK_SPARSE_JS}) -> ${KEYCLOAK_ROOT}"
  keycloak_clone_into "$KEYCLOAK_ROOT" "$KEYCLOAK_REF"
  echo "$KEYCLOAK_REF" >"$marker"
fi

ADMIN_UI="${KEYCLOAK_ROOT}/js/apps/admin-ui"
JS_DIR="${KEYCLOAK_ROOT}/js"

has_override_files() {
  find "$OVERRIDE_SRC" -type f ! -name '.gitkeep' 2>/dev/null | grep -q .
}

if [[ -d "$OVERRIDE_SRC" ]] && has_override_files; then
  echo "[build] Applying overrides ${OVERRIDE_SRC} -> admin-ui/src"
  rsync -a "$OVERRIDE_SRC/" "${ADMIN_UI}/src/"
fi

echo "[build] Copy maven-resources theme keycloak.v2 -> ${THEME_NAME} (FTL / messages)"
rm -rf "${ADMIN_UI}/maven-resources/theme/${THEME_NAME}"
cp -r "${ADMIN_UI}/maven-resources/theme/keycloak.v2" "${ADMIN_UI}/maven-resources/theme/${THEME_NAME}"

echo "[build] Rewrite paths: keycloak.v2/admin -> ${THEME_NAME}/admin"
sed -i "s|theme/keycloak.v2/admin|theme/${THEME_NAME}/admin|g" \
  "${ADMIN_UI}/vite.config.ts" \
  "${ADMIN_UI}/package.json"

cd "$JS_DIR"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
if ! command -v pnpm >/dev/null 2>&1; then
  corepack enable
  corepack prepare pnpm@10.33.2 --activate
fi
echo "[build] pnpm install (Keycloak js workspace)"
pnpm install --frozen-lockfile
echo "[build] pnpm: @keycloak/keycloak-admin-ui (vite)"
pnpm --filter @keycloak/keycloak-admin-ui build

mkdir -p "$OUT"
echo "[build] Stage theme -> ${OUT}"
rsync -a "${ADMIN_UI}/maven-resources/theme/${THEME_NAME}/admin/" "${OUT}/"
mkdir -p "${OUT}/resources"
rsync -a "${ADMIN_UI}/target/classes/theme/${THEME_NAME}/admin/resources/" "${OUT}/resources/"
echo "[build] Done: ${OUT} (theme.properties, index.ftl, messages/, resources/)"

if [[ -n "${OUT_UID:-}" && -n "${OUT_GID:-}" ]]; then
  echo "[build] chown ${OUT} -> ${OUT_UID}:${OUT_GID}"
  chown -R "${OUT_UID}:${OUT_GID}" "${OUT}" || true
fi
