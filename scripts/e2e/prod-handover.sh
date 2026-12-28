#!/usr/bin/env bash
# =====================================================================
# E2E — full prod-profile handover, compose-based (SETUP-037).
#
# Boots `infra/docker/compose/docker-compose.prod.yml` with the REAL prod
# profile: setup founds a swarm, schedules the API tier as swarm services,
# hands the ingress over and exits. Then it asserts the invariants that only
# appear at runtime:
#
#   1. the wizard is reachable through the bootstrap ingress and reports
#      `needsSetup`;
#   2. `POST /setup/trigger` opens the gate and the run reaches `completed`;
#   3. after completion `POST /setup/trigger` is refused with 409 (SETUP-002);
#   4. a platform restart (forced BFF task) leaves exactly ONE user row
#      (SETUP-001: no second known-password super-admin);
#   5. the API is ready through the swarm ingress after that restart.
#
# SKIP-BY-DESIGN. A clean VM, a registry and a Docker daemon are not always
# available, so this script exits 0 with `SKIP` unless it can run:
#   - `--require` turns a skip into a failure (use it in a gated CI job);
#   - `E2E_SKIP=1` always skips;
#   - no Docker/Compose/curl, or no usable port 80, skips as well.
#
# No registry is needed: `--build` (the default) builds the six tier images on
# the host. `--images` instead requires the `DEPLOYER_*_IMAGE` variables, which
# is the release path. The install-to-dashboard 3:00 budget cannot be asserted
# in build mode; it belongs to the registry-backed job (OPS-040).
#
# Usage:
#   sudo scripts/e2e/prod-handover.sh              # build + run + clean up
#   scripts/e2e/prod-handover.sh --images         # use DEPLOYER_*_IMAGE refs
#   scripts/e2e/prod-handover.sh --keep           # leave the stack for debugging
#   scripts/e2e/prod-handover.sh --require        # fail instead of skipping
# =====================================================================
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
PRODUCT_DIR=$(cd -- "${SCRIPT_DIR}/../.." && pwd)
COMPOSE_FILE="${PRODUCT_DIR}/infra/docker/compose/docker-compose.prod.yml"

MODE=build
KEEP=0
REQUIRE=0
TIMEOUT=900
PROJECT_NAME=${COMPOSE_PROJECT_NAME:-deployer-e2e}

BASE=http://127.0.0.1:80
PREFIX=${DEPLOYER_PREFIX:-}
SETUP_HOST="setup.deployer.localhost"
API_HOST="api.deployer.localhost"
[ -z "$PREFIX" ] || {
    SETUP_HOST="setup.${PREFIX}.deployer.localhost"
    API_HOST="api.${PREFIX}.deployer.localhost"
}

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m warn\033[0m %s\n' "$*" >&2; }
die() {
    printf '\033[1;31merror\033[0m %s\n' "$*" >&2
    exit 1
}

skip() {
    printf 'SKIP %s\n' "$*"
    if [ "$REQUIRE" -eq 1 ]; then
        exit 1
    fi
    exit 0
}

usage() {
    cat <<'EOF'
Usage: scripts/e2e/prod-handover.sh [options]

  --build      build the tier images on this host (default)
  --images     use the DEPLOYER_*_IMAGE variables (registry/release path)
  --keep       do not tear the stack down afterwards
  --require    fail (exit 1) instead of skipping when the host cannot run it
  --timeout N  seconds to wait for the handover (default: 900)
  -h, --help   this text

Needs Docker with a swarm-capable daemon and root/CAP_NET_BIND_SERVICE for
port 80. No registry is required in --build mode.
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --build) MODE=build; shift ;;
        --images) MODE=images; shift ;;
        --keep) KEEP=1; shift ;;
        --require) REQUIRE=1; shift ;;
        --timeout) TIMEOUT=${2:?"--timeout needs a value"}; shift 2 ;;
        --timeout=*) TIMEOUT=${1#*=}; shift ;;
        -h | --help) usage; exit 0 ;;
        *) die "unknown argument: $1 (try --help)" ;;
    esac
done

[ "${E2E_SKIP:-0}" = 1 ] && skip "E2E_SKIP=1"
command -v docker >/dev/null 2>&1 || skip "docker is not installed"
docker compose version >/dev/null 2>&1 || skip "docker compose v2 is required"
docker info >/dev/null 2>&1 || skip "cannot talk to the docker daemon"
command -v curl >/dev/null 2>&1 || skip "curl is required"
[ -f "$COMPOSE_FILE" ] || die "compose file not found: $COMPOSE_FILE"

if [ "$MODE" = images ]; then
    for var in DEPLOYER_BFF_IMAGE DEPLOYER_SVC_HEALTH_IMAGE \
        DEPLOYER_SVC_IDENTITY_IMAGE DEPLOYER_SVC_PROJECT_IMAGE \
        DEPLOYER_SVC_FLEET_IMAGE DEPLOYER_SVC_RUNTIME_IMAGE DEPLOYER_SVC_JOBS_IMAGE DEPLOYER_SVC_AGENT_IMAGE \
        DEPLOYER_WORKER_EXECUTION_IMAGE DEPLOYER_WORKER_DELIVERY_IMAGE \
        DEPLOYER_WORKER_MAINTENANCE_IMAGE DEPLOYER_WORKER_RECONCILIATION_IMAGE; do
        [ -n "${!var:-}" ] ||
            skip "--images needs ${var} (release manifest); use --build instead"
    done
fi

SWARM_BEFORE=$(docker info --format '{{.Swarm.LocalNodeState}}' 2>/dev/null || echo inactive)
# The prod profile founds a swarm and cleanup leaves it. Doing that on a daemon
# that already belongs to a cluster would delete that cluster's services, so a
# clean daemon (a CI runner or a fresh VM) is a precondition, not a preference.
[ "$SWARM_BEFORE" = active ] &&
    skip "this Docker daemon is already in a swarm; run the E2E on a clean daemon"

WORK=$(mktemp -d)
ENV_FILE="${WORK}/e2e.env"
cleanup() {
    [ "$KEEP" -eq 1 ] && return
    log "Cleaning up"
    compose down -v --remove-orphans >/dev/null 2>&1 || true
    # The API's supervisor creates swarm services; compose has no record of them.
    services=$(docker service ls --format '{{.Name}}' 2>/dev/null || true)
    if [ -n "$services" ]; then
        # shellcheck disable=SC2086
        docker service rm $services >/dev/null 2>&1 || true
    fi
    docker network rm deployer-platform >/dev/null 2>&1 || true
    docker volume rm deployer-node-agent-run deployer-node-agent-admin \
        deployer-node-agent-data deployer-traefik-config >/dev/null 2>&1 || true
    if [ "$SWARM_BEFORE" != active ]; then
        docker swarm leave --force >/dev/null 2>&1 || true
    fi
    rm -rf "$WORK"
}
trap cleanup EXIT

compose() {
    docker compose \
        --project-name "$PROJECT_NAME" \
        --env-file "$ENV_FILE" \
        -f "$COMPOSE_FILE" \
        --profile api "$@"
}

http() { # method path host [body] -> prints body, returns curl's status
    local method=$1 path=$2 host=$3 body=${4:-}
    if [ -n "$body" ]; then
        curl -fsS -m 15 -X "$method" "$BASE$path" \
            -H "Host: $host" -H 'content-type: application/json' -d "$body"
    else
        curl -fsS -m 15 -X "$method" "$BASE$path" -H "Host: $host"
    fi
}

http_status() { # method path host [body] -> prints the HTTP status
    local method=$1 path=$2 host=$3 body=${4:-}
    if [ -n "$body" ]; then
        curl -sS -m 15 -o /dev/null -w '%{http_code}' -X "$method" "$BASE$path" \
            -H "Host: $host" -H 'content-type: application/json' -d "$body"
    else
        curl -sS -m 15 -o /dev/null -w '%{http_code}' -X "$method" "$BASE$path" \
            -H "Host: $host"
    fi
}

wait_until() { # description, timeout, command...
    local what=$1 limit=$2
    shift 2
    local start now
    start=$(date +%s)
    until "$@" >/dev/null 2>&1; do
        now=$(date +%s)
        if [ $((now - start)) -gt "$limit" ]; then
            die "timed out after ${limit}s waiting for ${what}"
        fi
        sleep 5
    done
}

state_has() {
    local state
    state=$(http GET /setup/state "$SETUP_HOST")
    grep -q "$1" <<<"$state"
}
health_is_up() { [ "$(http_status GET /setup/health "$SETUP_HOST")" = 200 ]; }
api_ready() { [ "$(http_status GET /health/ready "$API_HOST")" = 200 ]; }
# ARCH-105: readiness of the WHOLE tier, not just the BFF's own probe.
tier_rollup_ready() {
    [ "$(http_status GET /health/platform/ready "$API_HOST")" = 200 ]
}
# Every `svc-*` swarm service has all its desired replicas running (`1/1`, no `0/`).
tier_converged() {
    local replicas
    replicas=$(docker service ls --format '{{.Name}} {{.Replicas}}' |
        grep -E '(^|-)svc-' | awk '{print $2}')
    [ -n "$replicas" ] || return 1
    case "$replicas" in
        *"0/"*) return 1 ;;
    esac
}

admin_count() {
    local pg user
    pg=$(docker ps -q --filter 'name=deployer-postgres' | head -1)
    [ -n "$pg" ] || {
        printf 'no-postgres'
        return
    }
    user=$(docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$pg" |
        sed -n 's/^POSTGRES_USER=//p' | tail -1)
    docker exec -u postgres "$pg" psql -U "${user:-deployer}" -d identity_db \
        -tAc 'select count(*) from "user"' | tr -d '[:space:]'
}

# ── prepare ────────────────────────────────────────────────────────────────
log "E2E project ${PROJECT_NAME} (mode ${MODE})"

PASSWORD="e2e-$(head -c 18 /dev/urandom | base64 | tr -d '/+=' | head -c 18)"
(umask 077 && cat >"$ENV_FILE" <<EOF
COMPOSE_PROJECT_NAME=${PROJECT_NAME}
AUTH_SECRET=$(head -c 48 /dev/urandom | base64 | tr -d '\n')
MANAGED_GLOBAL_DB_PASSWORD=$(head -c 48 /dev/urandom | tr -d '\n')
EOF
)

log "Validating the prod compose file"
compose config -q

# ── boot + handover ────────────────────────────────────────────────────────
if [ "$MODE" = build ]; then
    log "Building and starting the prod profile (this takes minutes)"
    compose up -d --build
else
    log "Starting the prod profile from the release images"
    compose up -d --no-build
fi

log "Waiting for the wizard on ${BASE} (Host: ${SETUP_HOST})"
wait_until "setup to serve the wizard" 300 state_has needsSetup
state_has '"state":"collecting"' ||
    log "Wizard answered (state: $(http GET /setup/state "$SETUP_HOST"))"

PAYLOAD=$(cat <<JSON
{"strategy":"local","name":"E2E Admin","email":"e2e@deployer.localhost","password":"${PASSWORD}","serverUrl":"http://${API_HOST}","managedWeb":"api-only"}
JSON
)

log "Triggering the handover"
trigger_body=$(http POST /setup/trigger "$SETUP_HOST" "$PAYLOAD")
printf '%s\n' "$trigger_body"
case "$trigger_body" in
    *'"accepted":true'*) ;;
    *) die "the trigger was not accepted: ${trigger_body}" ;;
esac

log "Waiting for the handover to converge (timeout ${TIMEOUT}s)"
# The gate opens at `launching`, so `/setup/health` is NOT the completion signal;
# `state: completed` is published after the ingress swap and the readiness wait.
wait_until "the setup run to complete" "$TIMEOUT" state_has '"state":"completed"'
wait_until "the API to be ready through the swarm ingress" "$TIMEOUT" api_ready
health_is_up || die "setup health is not 200 after completion"
log "Handover complete"

# ── ARCH-105: the full tier, including queue jobs + standalone workers ─────
wait_until "every svc-* swarm service to converge" "$TIMEOUT" tier_converged
tier_count=$(docker service ls --format '{{.Name}}' | grep -cE '(^|-)svc-')
[ "$tier_count" -ge 12 ] ||
    die "expected BFF + 7 services + 4 workers in the swarm, found ${tier_count} svc-* service(s)"
wait_until "the platform health roll-up to be ready" 180 tier_rollup_ready
log "Tier converged (${tier_count} services) and the platform roll-up is ready"

# ── invariant 1: post-setup trigger is refused ─────────────────────────────
status=$(http_status POST /setup/trigger "$SETUP_HOST" "$PAYLOAD")
if [ "$status" != 409 ]; then
    die "post-setup POST /setup/trigger returned ${status}, expected 409 (SETUP-002)"
fi
log "Post-setup trigger refused with 409"

# ── invariant 2: restart does not create a second admin ────────────────────
before=$(admin_count)
[ "$before" = 1 ] ||
    die "expected exactly 1 user after setup, found '${before}'"

svc=$(docker service ls --format '{{.Name}}' | grep -E '(^|-)svc-bff$' | head -1 || true)
if [ -n "$svc" ]; then
    log "Forcing a restart of ${svc}"
    docker service update --force "$svc" >/dev/null
elif bff=$(docker ps -q --filter 'name=svc-bff' | head -1) && [ -n "$bff" ]; then
    log "Restarting the BFF container"
    docker restart "$bff" >/dev/null
else
    die "could not locate the BFF service or container to restart"
fi

wait_until "the API to be ready after the restart" "$TIMEOUT" api_ready
sleep 10 # let admin bootstrap finish even if readiness answered early
after=$(admin_count)
[ "$after" = 1 ] ||
    die "a restart created extra users: before=${before}, after=${after} (SETUP-001)"

log "PASS — prod handover, 409 on re-trigger, and one admin after restart"
