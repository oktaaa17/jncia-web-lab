#!/usr/bin/env bash
# Pull-based self-host deployment script for JNCIA Web Lab.
# Auto-selects a free host port starting at PREFERRED_PORT (default: 8080),
# records the previous image for rollback, pulls the published GHCR image,
# verifies /healthz + gzip/immutable/CSP headers, and auto-rolls back on failure.
#
# Usage (run on VPS or pipe via SSH):
#   ssh root@172.20.30.180 'bash -s' < scripts/deploy-vps.sh
#   PREFERRED_PORT=8080 IMAGE_TAG=latest bash scripts/deploy-vps.sh
#
# Copyright (c) 2026 oktanetflow.vercel.app — MIT License

set -euo pipefail

DEPLOY_DIR="${DEPLOY_DIR:-/opt/jncia-web-lab}"
CONTAINER_NAME="${CONTAINER_NAME:-jncia-web-lab}"
IMAGE_NAME="${IMAGE_NAME:-ghcr.io/dimas-oktavian17/jncia-web-lab}"
IMAGE_TAG="${IMAGE_TAG:-latest}"
PREFERRED_PORT="${PREFERRED_PORT:-8080}"
MAX_PORT="${MAX_PORT:-8180}"
COMPOSE_URL="${COMPOSE_URL:-https://raw.githubusercontent.com/Dimas-oktavian17/jncia-web-lab/main/docker-compose.yml}"

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "ERROR: Required command '$1' is not installed on this host." >&2
    exit 1
  fi
}

require_cmd docker
require_cmd curl

if ! docker compose version >/dev/null 2>&1; then
  echo "ERROR: Docker Compose v2 plugin ('docker compose') is required." >&2
  exit 1
fi

is_port_busy() {
  local port="$1"
  if command -v ss >/dev/null 2>&1; then
    if ss -tlnH 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]${port}$"; then
      return 0
    fi
  elif command -v netstat >/dev/null 2>&1; then
    if netstat -tln 2>/dev/null | awk 'NR>2 {print $4}' | grep -Eq "[:.]${port}$"; then
      return 0
    fi
  fi
  if docker ps --format '{{.Ports}}' 2>/dev/null | grep -Eq "[:.]${port}->"; then
    return 0
  fi
  return 1
}

choose_port() {
  # Reuse the currently published port on updates so URLs stay stable.
  if [ "${FORCE_NEW_PORT:-0}" != "1" ] && docker ps --format '{{.Names}}' | grep -Fxq "${CONTAINER_NAME}"; then
    local existing
    existing="$(docker port "${CONTAINER_NAME}" 8080/tcp 2>/dev/null | head -n 1 | sed -E 's/.*:([0-9]+)$/\1/' || true)"
    if [ -n "${existing}" ] && echo "${existing}" | grep -Eq '^[0-9]+$'; then
      echo "${existing}"
      return 0
    fi
  fi

  local p="${PREFERRED_PORT}"
  while [ "${p}" -le "${MAX_PORT}" ]; do
    if ! is_port_busy "${p}"; then
      echo "${p}"
      return 0
    fi
    echo "Port ${p} is already allocated; trying $((p + 1))..." >&2
    p=$((p + 1))
  done

  echo "ERROR: No free port found in range ${PREFERRED_PORT}-${MAX_PORT}." >&2
  return 1
}

mkdir -p "${DEPLOY_DIR}"
cd "${DEPLOY_DIR}"

if [ ! -f docker-compose.yml ]; then
  if curl -fsSL "${COMPOSE_URL}" -o docker-compose.yml; then
    echo "Downloaded docker-compose.yml from ${COMPOSE_URL}"
  else
    echo "Could not download docker-compose.yml; writing embedded stack definition." >&2
    cat > docker-compose.yml <<'EOF'
services:
  jncia-web-lab:
    image: ${IMAGE_NAME:-ghcr.io/dimas-oktavian17/jncia-web-lab}:${IMAGE_TAG:-latest}
    container_name: jncia-web-lab
    restart: unless-stopped
    ports:
      - "${PORT:-8080}:8080"
    read_only: true
    tmpfs:
      - /tmp:rw,noexec,nosuid,mode=1777,size=16m
      - /var/cache/nginx:rw,noexec,nosuid,mode=1777,size=16m
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    deploy:
      resources:
        limits:
          cpus: "0.50"
          memory: 64M
        reservations:
          memory: 16M
    healthcheck:
      test: ["CMD", "wget", "-qO-", "http://127.0.0.1:8080/healthz"]
      interval: 30s
      timeout: 3s
      start_period: 5s
      retries: 3
    labels:
      org.opencontainers.image.vendor: "oktanetflow.vercel.app"
      org.opencontainers.image.url: "https://oktanetflow.vercel.app"
EOF
  fi
fi

CHOSEN_PORT="$(choose_port)"
echo "Selected host port: ${CHOSEN_PORT}"

PREV_IMAGE_ID="$(docker inspect --format='{{.Image}}' "${CONTAINER_NAME}" 2>/dev/null || true)"
PREV_TAG_ENV=""
if [ -f .env ]; then
  PREV_TAG_ENV="$(grep '^IMAGE_TAG=' .env | cut -d= -f2- || true)"
fi

if [ -n "${PREV_IMAGE_ID}" ]; then
  docker tag "${PREV_IMAGE_ID}" "${IMAGE_NAME}:rollback" >/dev/null 2>&1 || true
  echo "Saved rollback snapshot: ${PREV_IMAGE_ID} -> ${IMAGE_NAME}:rollback (previous tag: ${PREV_TAG_ENV:-unknown})"
fi

cat > .env <<EOF
IMAGE_NAME=${IMAGE_NAME}
IMAGE_TAG=${IMAGE_TAG}
PORT=${CHOSEN_PORT}
EOF

echo "Pulling ${IMAGE_NAME}:${IMAGE_TAG} ..."
if ! docker compose pull; then
  echo "ERROR: Failed to pull ${IMAGE_NAME}:${IMAGE_TAG}." >&2
  echo "If the GHCR package is private, set it to Public in GitHub Package settings or run 'docker login ghcr.io'." >&2
  exit 1
fi

echo "Starting ${CONTAINER_NAME} on port ${CHOSEN_PORT} ..."
docker compose up -d --remove-orphans

verify_release() {
  local base_url="http://127.0.0.1:${CHOSEN_PORT}"
  local ok=0
  for _ in $(seq 1 30); do
    if curl -fsS "${base_url}/healthz" 2>/dev/null | grep -qx 'ok'; then
      ok=1
      break
    fi
    sleep 1
  done
  if [ "${ok}" -ne 1 ]; then
    echo "ERROR: /healthz did not return 'ok' within 30s on ${base_url}" >&2
    return 1
  fi

  local index_headers
  index_headers="$(curl -sSI "${base_url}/")"
  echo "${index_headers}" | grep -iq '^cache-control:.*no-cache'
  echo "${index_headers}" | grep -iq '^x-content-type-options: nosniff'
  echo "${index_headers}" | grep -iq '^content-security-policy:'

  local js_asset
  js_asset="$(curl -fsS "${base_url}/" | grep -oE '/assets/index-[^"]+\.js' | head -n 1 || true)"
  if [ -n "${js_asset}" ]; then
    local asset_headers
    asset_headers="$(curl -sSI -H 'Accept-Encoding: gzip' "${base_url}${js_asset}")"
    echo "${asset_headers}" | grep -iq '^content-encoding: gzip'
    echo "${asset_headers}" | grep -iq '^cache-control:.*immutable'
  fi
  return 0
}

if ! verify_release; then
  echo "Post-deploy verification FAILED." >&2
  docker logs --tail 50 "${CONTAINER_NAME}" >&2 || true
  if [ -n "${PREV_IMAGE_ID}" ]; then
    echo "Rolling back to ${IMAGE_NAME}:rollback ..." >&2
    sed -i "s/^IMAGE_TAG=.*/IMAGE_TAG=rollback/" .env
    docker compose up -d --remove-orphans || true
  fi
  exit 1
fi

HOST_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
echo ""
echo "DEPLOYMENT VERIFIED"
echo "  Container:  ${CONTAINER_NAME}"
echo "  Image:      ${IMAGE_NAME}:${IMAGE_TAG}"
echo "  Port:       ${CHOSEN_PORT} -> 8080"
echo "  Health:     http://127.0.0.1:${CHOSEN_PORT}/healthz (ok)"
echo "  URL:        http://${HOST_IP:-<vps-ip>}:${CHOSEN_PORT}"
if [ -n "${PREV_IMAGE_ID}" ]; then
  echo "  Rollback:   cd ${DEPLOY_DIR} && sed -i 's/^IMAGE_TAG=.*/IMAGE_TAG=rollback/' .env && docker compose up -d"
fi
echo "  Logs:       docker logs -f ${CONTAINER_NAME}"
