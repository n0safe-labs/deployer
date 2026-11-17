#!/usr/bin/env bash
# =====================================================================
# `deployer upgrade` — phase 1 of OPS-018.
#
# Replaces the SWARM TIER's images one service at a time, health-gated, and
# rolls back every service it already touched when one fails. Nothing is
# replaced before a VERIFIED snapshot exists: `backup.sh` runs first and refuses
# to continue if the snapshot does not restore-verify, so an upgrade that goes
# wrong has a database to go back to.
#
# WHAT PHASE 1 DOES NOT DO (ceiling — see OPS-018 / OPS-019 / OPS-020)
#   - no release manifest or channel resolution: the target tags come from
#     `.env`, exactly the ones the installer pulled;
#   - no migration dry-run of its own: the BFF applies the global migrations on
#     boot inside the rollout, and the verified backup is the recovery point;
#   - no compose-owned service (svc-orchestrator, setup-prod): replacing the
#     process that schedules the tier is a compose action, not a swarm update;
#   - no mesh-agent replacement: it is a host container the orchestrator owns.
#
# Usage: scripts/upgrade.sh [--project NAME] [--env-file PATH] [--dry-run] [--yes]
# =====================================================================
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
PRODUCT_DIR=$(cd -- "${SCRIPT_DIR}/.." && pwd)
COMPOSE_FILE="${PRODUCT_DIR}/infra/docker/compose/docker-compose.prod.yml"
ENV_FILE="${PRODUCT_DIR}/.env"
BACKUP_DIR="${PRODUCT_DIR}/backups"
MIGRATIONS_DIR="${PRODUCT_DIR}/packages/nest/schema/migrations/global"

PROJECT_NAME=""
DRY_RUN=0
ASSUME_YES=0

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m warn\033[0m %s\n' "$*" >&2; }
die() {
    printf '\033[1;31merror\033[0m %s\n' "$*" >&2
    exit 1
}

usage() {
    cat <<'EOF'
Upgrade the platform tier from the image tags in `.env`.

Usage: scripts/upgrade.sh [options]

Options:
  --project NAME   compose project name (default: COMPOSE_PROJECT_NAME, else nextjs-nestjs)
  --env-file PATH  deployment env file (default: <product>/.env)
  --dry-run        print the plan; take no backup and change no image
  --yes            do not prompt before replacing images
  -h, --help       this text

The backup is NOT optional: a failed snapshot aborts the upgrade before any
image is replaced. Recover with scripts/restore.sh <snapshot-dir>.
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --project) PROJECT_NAME=${2:?"--project needs a value"}; shift 2 ;;
        --project=*) PROJECT_NAME=${1#*=}; shift ;;
        --env-file) ENV_FILE=${2:?"--env-file needs a value"}; shift 2 ;;
        --env-file=*) ENV_FILE=${1#*=}; shift ;;
        --dry-run) DRY_RUN=1; shift ;;
        --yes) ASSUME_YES=1; shift ;;
        -h | --help) usage; exit 0 ;;
        *) die "unknown argument: $1 (try --help)" ;;
    esac
done

env_get() {
    [ -f "$ENV_FILE" ] || return 0
    sed -n "s/^$1=//p" "$ENV_FILE" | tail -1
}

run() {
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '+ %s\n' "$*"
    else
        "$@"
    fi
}

# ── preflight ──────────────────────────────────────────────────────────────
preflight() {
    command -v docker >/dev/null 2>&1 || die "docker is not installed"
    docker info >/dev/null 2>&1 ||
        die "cannot talk to the docker daemon (is it running? is this user in the 'docker' group?)"
    [ -f "$ENV_FILE" ] || die "no env file at ${ENV_FILE} (run scripts/install.sh first)"
    [ -f "$COMPOSE_FILE" ] || die "compose file not found: $COMPOSE_FILE"

    [ -n "$PROJECT_NAME" ] || PROJECT_NAME=$(env_get COMPOSE_PROJECT_NAME)
    [ -n "$PROJECT_NAME" ] || PROJECT_NAME=nextjs-nestjs

    # An upgrade needs an installed tier. `svc-bff` is the one service the
    # orchestrator schedules in every shape, so its absence means "not installed",
    # not "nothing to do".
    if [ "$DRY_RUN" -eq 0 ]; then
        docker service inspect "$(service_name bff)" >/dev/null 2>&1 ||
            die "service $(service_name bff) does not exist — this is not an installed platform (use scripts/install.sh)"
    fi
}

service_name() {
    local base=$1
    local prefix
    prefix=$(env_get DEPLOYER_PREFIX)
    case "$base" in
        web) printf 'deployer-managed-web%s' "${prefix:+-${prefix}}" ;;
        *) printf 'svc-%s%s' "$base" "${prefix:+-${prefix}}" ;;
    esac
}

# ── target images ──────────────────────────────────────────────────────────
# Ordered: the services first, the public surface last. Ranks mirror
# `packages/orchestrator/src/resources.ts`.
TARGETS=(
    "health:DEPLOYER_SVC_HEALTH_IMAGE"
    "identity:DEPLOYER_SVC_IDENTITY_IMAGE"
    "project:DEPLOYER_SVC_PROJECT_IMAGE"
    "fleet:DEPLOYER_SVC_FLEET_IMAGE"
    "runtime:DEPLOYER_SVC_RUNTIME_IMAGE"
    "bff:DEPLOYER_BFF_IMAGE"
    "web:DEPLOYER_WEB_IMAGE"
)

# Resolve the plan in the MAIN shell: `die` inside `$(…)` would only exit the
# subshell and let the loop continue with an empty image.
PLAN=()

build_plan() {
    PLAN=()
    local entry name var image service
    for entry in "${TARGETS[@]}"; do
        name=${entry%%:*}
        var=${entry#*:}
        image=$(env_get "$var")
        if [ -z "$image" ]; then
            if [ "$name" = "web" ]; then
                # Web is optional: an install with no managed web has nothing to update.
                continue
            fi
            die "${var} is empty in ${ENV_FILE} — an upgrade needs every tier image tag"
        fi
        service=$(service_name "$name")
        PLAN+=("${service}|${image}")
    done
}

# ── backup gate (the one thing an upgrade cannot skip) ─────────────────────
take_verified_backup() {
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '+ %s --project %s --out %s --label pre-upgrade\n' \
            "${SCRIPT_DIR}/backup.sh" "$PROJECT_NAME" "$BACKUP_DIR"
        return
    fi
    log "Taking a verified pre-upgrade snapshot"
    # `backup.sh` runs `restore.sh --verify-only` on what it wrote: a snapshot
    # whose checksums do not verify is a FAILED backup, and this refuses to
    # continue instead of replacing images with no recovery point.
    "${SCRIPT_DIR}/backup.sh" --project "$PROJECT_NAME" --out "$BACKUP_DIR" --label pre-upgrade ||
        die "pre-upgrade backup failed; refusing to replace any image"
}

# ── migration visibility (read-only) ───────────────────────────────────────
report_pending_migrations() {
    [ -d "$MIGRATIONS_DIR" ] || return 0
    # The global layout is `<timestamp>_<tag>/migration.sql` and has no journal
    # (ARCH-040), so the folder listing IS the ordered plan. This reports what
    # the new BFF will apply; it performs no write.
    local count
    count=$(find "$MIGRATIONS_DIR" -mindepth 1 -maxdepth 1 -type d | wc -l | tr -d ' ')
    log "Migration set in this checkout: ${count} global migration(s); the BFF applies any pending one on boot (recovery point: the snapshot above)"
}

# ── rollout ────────────────────────────────────────────────────────────────
UPDATED=()

rollback_all() {
    local service
    warn "Rolling back ${#UPDATED[@]} updated service(s), newest first"
    local index
    for ((index = ${#UPDATED[@]} - 1; index >= 0; index--)); do
        service=${UPDATED[index]}
        log "Rolling back ${service}"
        # Swarm's own failureAction may already have rolled this one back; that
        # is success, not an error.
        docker service update --rollback --wait "$service" >/dev/null 2>&1 ||
            warn "rollback of ${service} did not report success — inspect it with: docker service ps ${service}"
    done
}

confirm() {
    [ "$ASSUME_YES" -eq 1 ] && return 0
    printf 'Replace the tier images now? [y/N] '
    local answer
    read -r answer || answer=""
    case "$answer" in
        y | Y | yes | YES) return 0 ;;
        *) die "aborted; nothing was replaced" ;;
    esac
}

upgrade() {
    log "Platform upgrade (project ${PROJECT_NAME})"

    # Print the plan first, so a failure halfway is never a surprise and --dry-run
    # is a real preview.
    build_plan
    local plan service image
    for plan in "${PLAN[@]}"; do
        service=${plan%%|*}
        image=${plan#*|}
        printf '  %-28s %s\n' "$service" "$image"
    done

    if [ "$DRY_RUN" -eq 1 ]; then
        take_verified_backup
        report_pending_migrations
        log "Dry run complete — no snapshot taken and no image replaced"
        return
    fi

    confirm
    take_verified_backup
    report_pending_migrations

    for plan in "${PLAN[@]}"; do
        service=${plan%%|*}
        image=${plan#*|}

        if ! docker service inspect "$service" >/dev/null 2>&1; then
            if [ "$service" = "$(service_name web)" ]; then
                log "Skipping ${service} (no managed web on this node)"
                continue
            fi
            die "${service} does not exist — the tier is incomplete; run scripts/install.sh"
        fi

        log "Updating ${service} -> ${image}"
        if ! docker service update --image "$image" --wait "$service"; then
            warn "Update of ${service} failed its health gate"
            UPDATED+=("$service")
            rollback_all
            die "upgrade rolled back. The database was not restored; it is unchanged unless the BFF applied a migration (snapshot: ${BACKUP_DIR}, restore with scripts/restore.sh)"
        fi
        UPDATED+=("$service")
    done

    log "Upgrade complete — ${#UPDATED[@]} service(s) updated and healthy"
}

preflight
upgrade
