#!/usr/bin/env bash
# =====================================================================
# Boot the compose-managed platform for the journey specs, and stop when it
# is signed-in ready.
#
#   playwright/boot-stack.sh              # build + up + complete the wizard
#   playwright/boot-stack.sh --no-build   # reuse the images already built
#   playwright/boot-stack.sh --down       # tear the stack down
#
# WHAT IT SOLVES THAT COMPOSE DOES NOT
# `up` alone leaves the wizard waiting: nothing writes `node_config`, so no
# platform secret exists and the tier never gets a database URL. This script
# performs the same two calls the UI makes — `GET /setup/state` and
# `POST /setup/trigger` — so the stack ends up with one admin, a platform
# secret and a scheduled tier. That is the "setup node_config/platform secret"
# blocker the specs cannot cross on their own.
#
# Writes `playwright/.env.e2e` for the runner:
#   E2E_BASE_URL / E2E_API_URL / E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD
# =====================================================================
set -euo pipefail

ROOT="${E2E_STACK_ROOT:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
SCRIPT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

COMPOSE_FILE="infra/docker/compose/docker-compose.services.dev.yml"
PROJECT="${COMPOSE_PROJECT_NAME:-nextjs-nestjs}"
INGRESS="http://127.0.0.1"
SETUP_HOST="${SETUP_HOST:-setup.deployer.localhost}"
API_HOST="${API_HOST:-api.deployer.localhost}"
WEB_HOST="${WEB_HOST:-web.deployer.localhost}"
ADMIN_EMAIL="${E2E_ADMIN_EMAIL:-admin@deployer.localhost}"
ADMIN_PASSWORD="${E2E_ADMIN_PASSWORD:-e2e-admin-password}"
STATE_FILE="${SCRIPT_ROOT}/playwright/.env.e2e"

MODE=build
for arg in "$@"; do
    case "$arg" in
        --no-build) MODE=images ;;
        --build) MODE=build ;;
        --down) MODE=down ;;
        -h | --help) sed -n '2,20p' "$0"; exit 0 ;;
        *) echo "unknown argument: $arg" >&2; exit 2 ;;
    esac
done

compose() {
    docker compose -f "$COMPOSE_FILE" --project-name "$PROJECT" --profile all "$@"
}

if [ "$MODE" = down ]; then
    compose down -v --remove-orphans || true
    docker service rm deployer-postgres deployer-traefik >/dev/null 2>&1 || true
    rm -f "$STATE_FILE"
    echo "stack down"
    exit 0
fi

# The compose profile runs its own Traefik and Postgres; a leftover SWARM copy of
# either owns :80 (or the published API port) and the boot then fails with a
# "port is already allocated" that names the wrong service.
docker service rm deployer-postgres deployer-traefik >/dev/null 2>&1 || true
# A stale host-level agent from an earlier profile keeps its name and volume.
docker rm -f deployer-node-agent >/dev/null 2>&1 || true

echo "==> compose up (${MODE})"
if [ "$MODE" = build ]; then
    compose up -d --build
else
    compose up -d
fi

state() {
    curl -fsS -m 5 "${INGRESS}/setup/state" -H "Host: ${SETUP_HOST}" || true
}
ready() {
    [ "$(curl -s -o /dev/null -w '%{http_code}' -m 5 "${INGRESS}/health/ready" -H "Host: ${API_HOST}")" = "200" ]
}

echo "==> waiting for the wizard (${INGRESS}, Host: ${SETUP_HOST})"
for _ in $(seq 1 180); do
    if state | grep -q .; then break; fi
    sleep 5
done
state | grep -q '"state"' || {
    echo "setup never answered; last logs:" >&2
    compose logs --tail 60 setup-dev >&2
    exit 1
}
echo "    $(state)"

if ready; then
    echo "==> already converged (api ready)"
else
    echo "==> POST /setup/trigger"
    payload=$(printf '{"strategy":"local","name":"E2E Admin","email":"%s","password":"%s","serverUrl":"http://%s","managedWeb":"api-only"}' \
        "$ADMIN_EMAIL" "$ADMIN_PASSWORD" "$API_HOST")
    trigger=$(curl -fsS -m 30 -X POST "${INGRESS}/setup/trigger" \
        -H "Host: ${SETUP_HOST}" -H 'content-type: application/json' -d "$payload" || true)
    echo "    $trigger"
    case "$trigger" in
        *'"accepted":true'* | *'"state"'*) ;;
        *) echo "trigger was not accepted; the wizard state is: $(state)" >&2; exit 1 ;;
    esac
    echo "==> waiting for the tier to become ready"
    for _ in $(seq 1 180); do
        if ready; then break; fi
        sleep 5
    done
    ready || {
        echo "API never became ready; setup state: $(state)" >&2
        compose logs --tail 80 setup-dev svc-orchestrator >&2
        exit 1
    }
fi

cat >"$STATE_FILE" <<EOF
E2E_BASE_URL=http://${WEB_HOST}
E2E_API_URL=http://${API_HOST}
E2E_ADMIN_EMAIL=${ADMIN_EMAIL}
E2E_ADMIN_PASSWORD=${ADMIN_PASSWORD}
EOF

echo "==> ready"
echo "    dashboard: http://${WEB_HOST}"
echo "    api:       http://${API_HOST}"
echo "    env file:  ${STATE_FILE}"
