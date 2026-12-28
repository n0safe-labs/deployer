#!/usr/bin/env bash
# =====================================================================
# E2E — split-stack integration suite on a real Postgres 16.
#
# Runs the orchestrator's split-database integration specs in one Vitest
# invocation from the repo root:
#   - service-database-five-db.integration.spec.ts
#   - service-database-five-process.integration.spec.ts
#   - service-database-platform.integration.spec.ts
#   - split-e2e.integration.spec.ts (five split services + real BFF)
#
# Unless DEPLOYER_TEST_DATABASE_URL is already set, starts a throwaway
# postgres:16-alpine container on 127.0.0.1 and removes it on exit (pass
# --keep to leave it running for debugging). The existing URL path never
# starts Docker and never prints the password.
#
# Usage:
#   scripts/e2e/split-stack-e2e.sh [--keep] [spec ...]
#
#   --keep       keep a container this script started (SPLIT_E2E_KEEP=1 too)
#   spec ...     override the default spec list
#   -h, --help   this text
#
# Environment:
#   DEPLOYER_TEST_DATABASE_URL  use an existing Postgres admin URL
#   SPLIT_E2E_PG_NAME           container name (default deployer-split-e2e-pg)
#   SPLIT_E2E_PG_PORT           host port (default 55436)
#   SPLIT_E2E_KEEP=1            same as --keep
# =====================================================================
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
PRODUCT_DIR=$(cd -- "${SCRIPT_DIR}/../.." && pwd)

KEEP=${SPLIT_E2E_KEEP:-0}
SPEC_ARGS=()

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m warn\033[0m %s\n' "$*" >&2; }
die() {
    printf '\033[1;31merror\033[0m %s\n' "$*" >&2
    exit 1
}

usage() {
    cat <<'EOF'
Usage: scripts/e2e/split-stack-e2e.sh [--keep] [spec ...]

  --keep      keep the Postgres container started by this script
  spec ...    run these spec paths instead of the default split list
  -h, --help  this text

Uses DEPLOYER_TEST_DATABASE_URL when already set (no Docker started).
Otherwise starts postgres:16-alpine on 127.0.0.1:${SPLIT_E2E_PG_PORT:-55436}.
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --keep) KEEP=1; shift ;;
        -h | --help) usage; exit 0 ;;
        --*) die "unknown argument: $1 (try --help)" ;;
        *) SPEC_ARGS+=("$1"); shift ;;
    esac
done

command -v bun >/dev/null 2>&1 || die "bun is required"
[ -d "${PRODUCT_DIR}/node_modules" ] ||
    die "dependencies are not installed in ${PRODUCT_DIR}; run bun install first"

mask_db_url() {
    local rest=${1#*://}
    if [[ "$rest" == *@* ]]; then
        rest=${rest#*@}
    fi
    printf '%s' "$rest"
}

PG_NAME=${SPLIT_E2E_PG_NAME:-deployer-split-e2e-pg}
PG_PORT=${SPLIT_E2E_PG_PORT:-55436}
STARTED_PG=0
DB_URL=""

cleanup() {
    local status=$?
    trap - EXIT
    if [ "$STARTED_PG" -eq 1 ]; then
        if [ "$KEEP" -eq 1 ]; then
            warn "Keeping Postgres container ${PG_NAME}"
        else
            log "Removing Postgres container ${PG_NAME}"
            docker rm -f "$PG_NAME" >/dev/null 2>&1 || true
        fi
    fi
    exit "$status"
}
trap cleanup EXIT

if [ -n "${DEPLOYER_TEST_DATABASE_URL:-}" ]; then
    DB_URL=$DEPLOYER_TEST_DATABASE_URL
    log "Using existing DEPLOYER_TEST_DATABASE_URL ($(mask_db_url "$DB_URL"))"
else
    command -v docker >/dev/null 2>&1 ||
        die "docker is required unless DEPLOYER_TEST_DATABASE_URL is set"
    docker info >/dev/null 2>&1 || die "cannot talk to the docker daemon"
    if docker ps -a --format '{{.Names}}' | grep -Fxq "$PG_NAME"; then
        die "container '${PG_NAME}' already exists; remove it or set SPLIT_E2E_PG_NAME"
    fi

    log "Starting postgres:16-alpine as ${PG_NAME} on 127.0.0.1:${PG_PORT}"
    STARTED_PG=1
    docker run -d --name "$PG_NAME" \
        -e POSTGRES_USER=deployer \
        -e POSTGRES_PASSWORD=deployer \
        -e POSTGRES_DB=deployer \
        -p "127.0.0.1:${PG_PORT}:5432" \
        postgres:16-alpine >/dev/null

    READY=0
    for _ in $(seq 1 60); do
        if docker exec "$PG_NAME" pg_isready -U deployer -d deployer \
            >/dev/null 2>&1; then
            READY=1
            break
        fi
        sleep 1
    done
    [ "$READY" -eq 1 ] ||
        die "Postgres container ${PG_NAME} did not become ready within 60s"

    DB_URL="postgresql://deployer:deployer@127.0.0.1:${PG_PORT}/deployer"
fi

cd "$PRODUCT_DIR"

if [ "${#SPEC_ARGS[@]}" -eq 0 ]; then
    DEFAULT_SPECS=(
        "apps/api/tier/orchestrator/src/modules/service-release/service-database-five-db.integration.spec.ts"
        "apps/api/tier/orchestrator/src/modules/service-release/service-database-five-process.integration.spec.ts"
        "apps/api/tier/orchestrator/src/modules/service-release/service-database-platform.integration.spec.ts"
        "apps/api/tier/orchestrator/src/modules/service-release/split-e2e.integration.spec.ts"
    )
    SPEC_ARGS=("${DEFAULT_SPECS[@]}")
fi

for spec in "${SPEC_ARGS[@]}"; do
    [ -f "$spec" ] || die "spec not found: ${spec}"
done

export DEPLOYER_TEST_DATABASE_URL="$DB_URL"
log "Running ${#SPEC_ARGS[@]} split-stack integration spec(s)"
bun --bun vitest run --no-file-parallelism "${SPEC_ARGS[@]}"
