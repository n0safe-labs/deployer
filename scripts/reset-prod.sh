#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────────────────
# Full teardown of a PROD deployment.
#
# `docker compose down -v` is NOT enough, for two reasons:
#
#   1. COMPOSE ONLY OWNS WHAT IT CREATED. The Postgres data volume
#      (`deployer_postgres_data`), the ingress config (`deployer-traefik-config`)
#      and the node-agent volumes are created at runtime by the orchestrator, so
#      `down -v` reports them as "not created by Docker Compose" and leaves them.
#   2. THE SWARM TASKS HOLD THEM. A volume cannot be removed while a running
#      task mounts it, and `down -v` still exits 0 — a HALF-reset that looks
#      complete. Services therefore go FIRST, and the script waits for the tasks.
#
# WHY THE VOLUMES MUST GO TOGETHER: the platform Postgres password is derived
# from the platform secret stored in `<project>_api_local_db_data_prod`. Remove
# that volume and keep `deployer_postgres_data`, and the next install derives a
# new password against a data dir that still holds the old one:
#
#   password authentication failed for user "deployer"
#
# Usage:  bun run product deployer prod:reset [--yes] [--leave-swarm] [--dry-run]
# ─────────────────────────────────────────────────────────────────────────────
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
PRODUCT_DIR=$(cd -- "${SCRIPT_DIR}/.." && pwd)
COMPOSE_FILE="${PRODUCT_DIR}/infra/docker/compose/docker-compose.prod.yml"

ASSUME_YES=0
LEAVE_SWARM=0
DRY_RUN=0
PROJECT_NAME=""

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m warn\033[0m %s\n' "$*" >&2; }
die() {
    printf '\033[1;31merror\033[0m %s\n' "$*" >&2
    exit 1
}

usage() {
    cat <<'EOF'
Deployer prod reset

Usage: scripts/reset-prod.sh [--project NAME] [--yes] [--leave-swarm] [--dry-run]

  --project NAME   compose project name (default: COMPOSE_PROJECT_NAME, else nextjs-nestjs)
  --yes            do not ask for confirmation
  --leave-swarm    also run `docker swarm leave --force` (default: keep the cluster)
  --dry-run        print the commands without executing them
  -h, --help       this text

Removes: swarm services (deployer-*, svc-*), orchestrator-started containers,
the compose project and its volumes, every runtime volume owned by this
deployment, and the platform networks. Docker images are kept.
EOF
}

while [ $# -gt 0 ]; do
    case "$1" in
        --project) PROJECT_NAME="${2:?--project needs a value}"; shift 2 ;;
        --yes | -y) ASSUME_YES=1; shift ;;
        --leave-swarm) LEAVE_SWARM=1; shift ;;
        --dry-run) DRY_RUN=1; shift ;;
        -h | --help) usage; exit 0 ;;
        *) die "unknown argument: $1 (try --help)" ;;
    esac
done

run() {
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '   [dry-run] %s\n' "$*"
    else
        "$@"
    fi
}

# compose reads the same files the prod scripts do, in the same order — but a
# teardown must not depend on them existing: `down` only needs the project name
# and the compose file, and a half-removed stack has to be finishable even when
# the env file is gone.
ENV_ARGS=()
for env_file in ".env" ".env.local"; do
    if [ -f "${PRODUCT_DIR}/${env_file}" ]; then
        ENV_ARGS+=(--env-file "${PRODUCT_DIR}/${env_file}")
    fi
done

if [ -z "$PROJECT_NAME" ] && [ -f "${PRODUCT_DIR}/.env" ]; then
    PROJECT_NAME=$(grep -E '^COMPOSE_PROJECT_NAME=' "${PRODUCT_DIR}/.env" | tail -1 | cut -d= -f2- || true)
fi
PROJECT_NAME="${PROJECT_NAME:-nextjs-nestjs}"

log "prod reset — project=${PROJECT_NAME}"
if [ "$DRY_RUN" -eq 0 ] && [ "$ASSUME_YES" -eq 0 ]; then
    printf 'This DELETES the platform database, its volumes and the swarm services.\n'
    printf 'Type the project name (%s) to continue: ' "$PROJECT_NAME"
    read -r answer
    [ "$answer" = "$PROJECT_NAME" ] || die 'aborted'
fi

# ── 1. swarm services ───────────────────────────────────────────────────────
# Their tasks mount the runtime volumes; nothing below can succeed until they
# are gone. `service rm` is asynchronous, so wait for the task containers.
log "removing swarm services (deployer-*, svc-*)"
mapfile -t SERVICES < <(docker service ls --format '{{.Name}}' | grep -E '^(deployer-|svc-)' || true)
if [ "${#SERVICES[@]}" -gt 0 ]; then
    run docker service rm "${SERVICES[@]}"
    if [ "$DRY_RUN" -eq 0 ]; then
        log "waiting for tasks to stop"
        for _ in $(seq 60); do
            [ -z "$(docker ps -q --filter 'label=com.docker.swarm.service.id')" ] && break
            sleep 1
        done
    fi
else
    log "   none"
fi

# ── 2. containers the orchestrator starts outside compose ───────────────────
log "removing orchestrator-started containers"
# Shared by the removal here and the verification below, so the two cannot drift.
ORCH_FILTERS=(
    --filter 'name=deployer-node-agent'
    --filter 'name=deployer-traefik'
    --filter 'name=deployer-door-'
    --filter 'name=deployer-scanner'
    --filter 'name=deployer-trivy-scan'
    --filter 'name=deployer-grype-scan'
    --filter 'name=deployer-dive-scan'
)
mapfile -t CONTAINERS < <(docker ps -aq "${ORCH_FILTERS[@]}")
[ "${#CONTAINERS[@]}" -gt 0 ] && run docker rm -f "${CONTAINERS[@]}" || log "   none"

# ── 3. compose project ──────────────────────────────────────────────────────
# `down -v` removes what compose created (node SQLite, cache volumes); the
# runtime volumes below are NOT its own and are skipped with a warning.
log "compose down -v"
run docker compose "${ENV_ARGS[@]}" -f "$COMPOSE_FILE" --profile all --project-name "$PROJECT_NAME" \
    down -v --remove-orphans

# ── 4. runtime volumes ──────────────────────────────────────────────────────
# A WHITELIST, not `^deployer`: dev-stack and e2e-harness volumes live on the
# same daemon and a prod reset must not take them with it. The project pattern
# is `_prod`-suffixed only, for the same reason.
log "removing runtime volumes"
VOLUME_PATTERN="^deployer_postgres_data$|^deployer-traefik-config$|^deployer-node-agent-(admin|run|data)$|^deployer-mesh-(run|state)$|^deployer-redis-data$|^deployer-scanner-cache$|^deployer-storage-|^${PROJECT_NAME}_.*_prod$"
mapfile -t VOLUMES < <(docker volume ls --format '{{.Name}}' | grep -E "$VOLUME_PATTERN" || true)
if [ "${#VOLUMES[@]}" -eq 0 ]; then
    log "   none"
elif [ "$DRY_RUN" -eq 1 ]; then
    run docker volume rm -f "${VOLUMES[@]}"
else
    # The dev stack mounts the SAME runtime volumes by absolute name
    # (`deployer-traefik-config`, `deployer-node-agent-*`, `deployer-redis-data`),
    # so its containers — running OR merely stopped — keep them "in use" and
    # `volume rm` fails. Reap every holder, whoever started it, then delete.
    for volume in "${VOLUMES[@]}"; do
        mapfile -t HOLDERS < <(docker ps -aq --filter "volume=${volume}")
        if [ "${#HOLDERS[@]}" -gt 0 ]; then
            log "   ${volume}: removing holder(s) $(docker ps -a --filter "volume=${volume}" --format '{{.Names}}' | paste -sd, -)"
            docker rm -f "${HOLDERS[@]}" >/dev/null
        fi
    done
    # The daemon can lag behind the removal; retry instead of dying halfway.
    # Anything still mounted is reported by the verification step below.
    for _ in $(seq 10); do
        PENDING=()
        for volume in "${VOLUMES[@]}"; do
            if docker volume inspect "$volume" >/dev/null 2>&1; then
                PENDING+=("$volume")
            fi
        done
        [ "${#PENDING[@]}" -eq 0 ] && break
        docker volume rm -f "${PENDING[@]}" >/dev/null 2>&1 || true
        sleep 1
    done
fi

# ── 5. networks ─────────────────────────────────────────────────────────────
# Same trap as the volumes: the dev stack attaches to these networks by name,
# so a running dev container makes `network rm` fail with "active endpoints".
log "removing platform networks"
for net in deployer-platform-overlay deployer-platform; do
    docker network inspect "$net" >/dev/null 2>&1 || continue
    if [ "$DRY_RUN" -eq 1 ]; then
        run docker network rm "$net"
        continue
    fi
    for id in $(docker network inspect -f '{{range $id, $_ := .Containers}}{{$id}} {{end}}' "$net"); do
        docker network disconnect -f "$net" "$id" >/dev/null 2>&1 || true
    done
    docker network rm "$net" >/dev/null 2>&1 || true
    if docker network inspect "$net" >/dev/null 2>&1; then
        warn "network ${net} survived (still has endpoints)"
    fi
done

# ── 6. swarm membership (opt-in) ────────────────────────────────────────────
# Keeping it is the default: the next `up` converges the existing cluster
# idempotently and the node keeps its identity.
if [ "$LEAVE_SWARM" -eq 1 ]; then
    log "leaving the swarm"
    run docker swarm leave --force
fi

# ── verify ──────────────────────────────────────────────────────────────────
# down -v exits 0 even when a volume was still mounted, so trust a fresh read.
if [ "$DRY_RUN" -eq 1 ]; then
    log "dry run — nothing was removed"
    exit 0
fi

log "verifying"
LEFTOVER=0
leftovers=$(docker service ls --format '{{.Name}}' | grep -E '^(deployer-|svc-)' || true)
[ -n "$leftovers" ] && { warn "services survived:"; printf '   %s\n' $leftovers >&2; LEFTOVER=1; }
# Only containers this reset owns: the prod compose project, plus the ones the
# orchestrator starts outside compose. A bare `deployer*` prefix also matches
# DEV containers (`deployer-edge-connector`), so it must not be used here.
leftovers=$({ docker ps -a --filter "label=com.docker.compose.project=${PROJECT_NAME}" --format '{{.Names}}'
    docker ps -a --format '{{.Names}}' "${ORCH_FILTERS[@]}"; } | sort -u || true)
[ -n "$leftovers" ] && { warn "containers survived:"; printf '   %s\n' $leftovers >&2; LEFTOVER=1; }
leftovers=$(docker volume ls --format '{{.Name}}' | grep -E "$VOLUME_PATTERN" || true)
[ -n "$leftovers" ] && { warn "volumes survived (still mounted?):"; printf '   %s\n' $leftovers >&2; LEFTOVER=1; }
for net in deployer-platform-overlay deployer-platform; do
    if docker network inspect "$net" >/dev/null 2>&1; then
        warn "network survived (still has endpoints): $net"
        LEFTOVER=1
    fi
done

if [ "$LEFTOVER" -ne 0 ]; then
    echo >&2
    echo "❌ Reset INCOMPLETE — a survivor usually means a task or container still mounts it." >&2
    echo "   Stop it and re-run: bun run product deployer prod:reset" >&2
    exit 1
fi

echo
echo "✅ Clean. \`bun run product deployer prod up --build\` will serve a fresh wizard."
if [ ! -f "${PRODUCT_DIR}/.env" ]; then
    warn "no ${PRODUCT_DIR}/.env — the prod scripts read it; create it (scripts/install.sh does) before \`up\`."
fi
