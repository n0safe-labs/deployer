#!/usr/bin/env bash
# =====================================================================
# `deployer upgrade` — phase 2 of OPS-018.
#
# Replaces the COMPOSE-OWNED orchestrator/setup pair and then the SWARM TIER's
# images one service at a time, health-gated, and rolls back every service it
# already touched when one fails. Nothing is replaced before a VERIFIED snapshot
# exists: `backup.sh` runs first and refuses to continue if the snapshot does not
# restore-verify, so an upgrade that goes wrong has a database to go back to.
#
# WHAT PHASE 2 DOES
#   - compose-owned `svc-orchestrator` and `setup-prod` first, because they are
#     the processes that own the tier and the onboarding surface;
#   - then the swarm tier in dependency order, with cross-service rollback;
#   - setup has no `image:` key in the tracked Compose file, so its registry ref
#     is pulled and retagged to `<project>-setup-prod:latest` before `up`;
#   - when DEPLOYER_RELEASE_MANIFEST_URL is configured, the target refs come
#     from the verified manifest/channel index resolved by
#     scripts/resolve-release.ts; otherwise they come from `.env`, exactly the
#     ones the installer pulled;
#   - no migration dry-run of its own: the BFF applies the global migrations on
#     boot inside the rollout, and the verified backup is the recovery point;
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
# Never inherit a previous resolver run from the calling shell; only the
# resolve_release call below may turn manifest mode on.
DEPLOYER_RESOLVED_RELEASE=0

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m warn\033[0m %s\n' "$*" >&2; }
die() {
    printf '\033[1;31merror\033[0m %s\n' "$*" >&2
    exit 1
}

usage() {
    cat <<'EOF'
Upgrade the Compose-owned orchestrator/setup and the platform tier from the
verified release manifest, or the image tags in `.env` when no manifest is set.

Usage: scripts/upgrade.sh [options]

Options:
  --project NAME   compose project name (default: COMPOSE_PROJECT_NAME, else nextjs-nestjs)
  --env-file PATH  deployment env file (default: <product>/.env)
  --dry-run        print the plan; take no backup and change no image
  --yes            do not prompt before replacing images
  -h, --help       this text

The backup is NOT optional: a failed snapshot aborts the upgrade before any
image is replaced. Recover with scripts/restore.sh <snapshot-dir>.

When DEPLOYER_RELEASE_MANIFEST_URL is set (environment or env file), the image
references come from the signed release resolved by
scripts/resolve-release.ts instead of the tags in .env. Without a manifest the
.env tags are used unchanged.

DEPLOYER_SVC_ORCHESTRATOR_IMAGE and DEPLOYER_SETUP_IMAGE are upgraded via
`docker compose up`; setup is retagged to <project>-setup-prod:latest because
the tracked Compose file does not declare an `image:` for it.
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

# ── signed release resolution ──────────────────────────────────────────────
# Same contract as install.sh: when DEPLOYER_RELEASE_MANIFEST_URL is set the
# verified manifest supplies the image references, and a stale tag in .env does
# not win. Without a manifest the .env path is unchanged.
RELEASE_ENV_VARS=(
    DEPLOYER_ENV
    DEPLOYER_IMAGE_SOURCE
    DEPLOYER_RELEASE_MANIFEST_URL
    DEPLOYER_RELEASE_PUBLIC_KEY
    DEPLOYER_RELEASE_PUBLIC_KEY_FILE
    DEPLOYER_RELEASE_VERSION
    DEPLOYER_RELEASE_CHANNEL
    DEPLOYER_ALLOW_LOCAL_BUILD
    DEPLOYER_ALLOW_TAG_DEPLOY
)

release_env_value() {
    local value=${!1:-}
    [ -n "$value" ] || value=$(env_get "$1")
    printf '%s' "$value"
}

manifest_configured() {
    [ -n "$(release_env_value DEPLOYER_RELEASE_MANIFEST_URL)" ]
}

export_release_env() {
    local var value
    for var in "${RELEASE_ENV_VARS[@]}"; do
        value=$(release_env_value "$var")
        [ -z "$value" ] || export "${var}=${value}"
    done
}

resolve_release() {
    command -v bun >/dev/null 2>&1 ||
        die "a manifest-driven upgrade needs bun on PATH to verify the signed release; unset DEPLOYER_RELEASE_MANIFEST_URL to keep using .env image tags"
    export_release_env
    log "Resolving release from $(release_env_value DEPLOYER_RELEASE_MANIFEST_URL)"
    local output
    output=$(bun --bun "${SCRIPT_DIR}/resolve-release.ts") ||
        die "release resolution failed; no image was pulled and nothing was replaced"
    set -a
    eval "$output"
    set +a
    [ "${DEPLOYER_RESOLVED_RELEASE:-0}" = "1" ] ||
        die "the resolver returned no release marker; refusing to fall back to .env silently"
    log "Release ${DEPLOYER_RELEASE_VERSION} resolved (${DEPLOYER_IMAGE_SOURCE})"
}

release_requires_build() {
    [ "${DEPLOYER_RESOLVED_RELEASE:-0}" = "1" ] &&
        [ "${DEPLOYER_IMAGE_SOURCE:-}" = "local-build" ]
}

image_ref() {
    local value
    if [ "${DEPLOYER_RESOLVED_RELEASE:-0}" = "1" ]; then
        value=${!1:-}
        [ -n "$value" ] || value=$(env_get "$1")
    else
        value=$(env_get "$1")
        [ -n "$value" ] || value=${!1:-}
    fi
    printf '%s' "$value"
}

run() {
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '+ %s\n' "$*"
    else
        "$@"
    fi
}

compose() {
    # The prod stack names the console image `MANAGED_WEB_APP_IMAGE` and defaults
    # the install job to a local identity tag; the release variables are
    # `DEPLOYER_WEB_IMAGE` and `DEPLOYER_SVC_IDENTITY_IMAGE`. Bridge them so a
    # Compose-owned recreate cannot fall back to a local tag that no release
    # pulled.
    local web_image install_image
    web_image=$(image_ref MANAGED_WEB_APP_IMAGE)
    [ -n "$web_image" ] || web_image=$(image_ref DEPLOYER_WEB_IMAGE)
    install_image=$(image_ref DEPLOYER_INSTALL_IMAGE)
    [ -n "$install_image" ] || install_image=$(image_ref DEPLOYER_SVC_IDENTITY_IMAGE)
    MANAGED_WEB_APP_IMAGE="$web_image" \
        DEPLOYER_INSTALL_IMAGE="$install_image" \
        docker compose \
        --project-name "$PROJECT_NAME" \
        --env-file "$ENV_FILE" \
        -f "$COMPOSE_FILE" \
        --profile all "$@"
}

# Setup is the one Compose service without an `image:` key, so Compose names its
# image from the build tags block (`<project>-setup-prod:latest`). A release
# ref is retagged to that name; no tracked Compose file is edited.
setup_compose_image() {
    printf '%s-setup-prod:latest' "$PROJECT_NAME"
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
# `web` is the only optional tier tag. The compose-owned pair is handled before
# the tier: replacing the process that schedules the tier must not race a tier
# rollout from the outside.
TARGETS=(
    "health:DEPLOYER_SVC_HEALTH_IMAGE"
    "identity:DEPLOYER_SVC_IDENTITY_IMAGE"
    "project:DEPLOYER_SVC_PROJECT_IMAGE"
    "fleet:DEPLOYER_SVC_FLEET_IMAGE"
    "runtime:DEPLOYER_SVC_RUNTIME_IMAGE"
    "bff:DEPLOYER_BFF_IMAGE"
    "web:DEPLOYER_WEB_IMAGE"
)

# Compose service name and the variable that owns its image. These are replaced
# with `docker compose up`, not `docker service update`.
COMPOSE_TARGETS_DEF=(
    "svc-orchestrator:DEPLOYER_SVC_ORCHESTRATOR_IMAGE"
    "setup-prod:DEPLOYER_SETUP_IMAGE"
)

# Resolve the plan in the MAIN shell: `die` inside `$(…)` would only exit the
# subshell and let the loop continue with an empty image.
PLAN=()
COMPOSE_TARGETS=()

build_plan() {
    PLAN=()
    local entry name var image service
    for entry in "${TARGETS[@]}"; do
        name=${entry%%:*}
        var=${entry#*:}
        image=$(image_ref "$var")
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

build_compose_plan() {
    COMPOSE_TARGETS=()
    local entry service var image
    for entry in "${COMPOSE_TARGETS_DEF[@]}"; do
        service=${entry%%:*}
        var=${entry#*:}
        image=$(image_ref "$var")
        if [ -z "$image" ]; then
            # Existing installs predate these variables. Do not make the tier
            # upgrade impossible: say exactly what was skipped and continue.
            warn "${var} is empty in ${ENV_FILE}; skipping the Compose-owned ${service} replacement"
            continue
        fi
        COMPOSE_TARGETS+=("${service}|${image}|${var}")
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
COMPOSE_UPDATED=()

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

# The container a Compose service owns. Used to capture the PREVIOUS image id
# before replacing it, so a failed health gate can put the exact bytes back.
compose_container() {
    printf '%s-%s' "$PROJECT_NAME" "$1"
}

container_image_id() {
    docker inspect --format '{{.Image}}' "$(compose_container "$1")" 2>/dev/null || true
}

retag_setup_image() {
    local ref
    ref=$(image_ref DEPLOYER_SETUP_IMAGE)
    [ -n "$ref" ] || return 0
    log "Tagging ${ref} as $(setup_compose_image) (setup has no image: in Compose)"
    run docker tag "$ref" "$(setup_compose_image)" ||
        die "could not retag the setup image; no image was replaced"
}

# ── schema compatibility gate ──────────────────────────────────────────────
schema_compatibility_gate() {
    local manifest="${DEPLOYER_RELEASE_MANIFEST_FILE:-$(release_env_value DEPLOYER_RELEASE_MANIFEST_FILE)}"
    if [ "${DEPLOYER_RESOLVED_RELEASE:-0}" != "1" ] && [ -z "$manifest" ]; then
        return 0
    fi
    if [ -z "$manifest" ] || [ -z "${DEPLOYER_INSTALLED_VERSION:-}" ] || [ -z "${DEPLOYER_INSTALLED_SCHEMA_GLOBAL:-}" ]; then
        warn "schema compatibility gate skipped: set DEPLOYER_RELEASE_MANIFEST_FILE, DEPLOYER_INSTALLED_VERSION and DEPLOYER_INSTALLED_SCHEMA_GLOBAL to enforce it"
        return 0
    fi
    command -v bun >/dev/null 2>&1 ||
        die "the schema compatibility gate needs bun on PATH; refusing to pull images without checking it"
    bun --bun "${SCRIPT_DIR}/check-schema-compatibility.ts" \
        --current-version "${DEPLOYER_INSTALLED_VERSION}" \
        --current-schema "${DEPLOYER_INSTALLED_SCHEMA_GLOBAL}" \
        --manifest "$manifest" \
        ${DEPLOYER_CLUSTER_SCHEMA_GLOBAL:+--cluster-schema "$DEPLOYER_CLUSTER_SCHEMA_GLOBAL"} ||
        die "schema compatibility gate refused the upgrade; no image was pulled"
}

pull_compose_images() {
    local plan service image var
    if release_requires_build; then
        # Local-build refs (:local) are not in a registry. They were built on
        # this node by install.sh; replacing with them is a local rollout.
        log "Release source is local-build; using the locally built images (no registry pull)"
    else
        for plan in "${COMPOSE_TARGETS[@]}"; do
            IFS='|' read -r service image var <<<"$plan"
            log "Pulling ${var}=${image}"
            run docker pull "$image" ||
                die "could not pull ${image}; no image was replaced"
        done
    fi
    retag_setup_image
}

rollback_compose() {
    [ "${#COMPOSE_UPDATED[@]}" -gt 0 ] || return 0
    warn "Rolling back ${#COMPOSE_UPDATED[@]} Compose-owned service(s), newest first"
    local plan service image index
    for ((index = ${#COMPOSE_UPDATED[@]} - 1; index >= 0; index--)); do
        plan=${COMPOSE_UPDATED[index]}
        service=${plan%%|*}
        image=${plan#*|}
        if [ -z "$image" ]; then
            warn "no previous image id was recorded for ${service}; inspect it with: docker compose ps"
            continue
        fi
        case "$service" in
            svc-orchestrator)
                log "Rolling back ${service} -> ${image}"
                DEPLOYER_SVC_ORCHESTRATOR_IMAGE="$image" \
                    compose up -d --no-build --no-deps --force-recreate "$service" >/dev/null 2>&1 ||
                    warn "rollback of ${service} did not report success — inspect it with: docker compose ps"
                ;;
            setup-prod)
                log "Rolling back ${service} -> ${image}"
                if docker image inspect "$image" >/dev/null 2>&1; then
                    docker tag "$image" "$(setup_compose_image)" >/dev/null 2>&1 || true
                    compose up -d --no-build --no-deps --force-recreate "$service" >/dev/null 2>&1 ||
                        warn "rollback of ${service} did not report success — inspect it with: docker compose ps"
                else
                    warn "previous image ${image} for ${service} is no longer present; cannot roll it back"
                fi
                ;;
        esac
    done
}

apply_compose_targets() {
    local plan service image var previous
    for plan in "${COMPOSE_TARGETS[@]}"; do
        IFS='|' read -r service image var <<<"$plan"
        previous=$(container_image_id "$service")
        # Record the failed attempt too: rollback_compose must be able to put
        # back the service that just failed its own gate.
        COMPOSE_UPDATED+=("${service}|${previous}")
        log "Replacing Compose-owned ${service} -> ${image}"
        case "$service" in
            svc-orchestrator)
                if ! DEPLOYER_SVC_ORCHESTRATOR_IMAGE="$image" \
                    compose up -d --no-build --no-deps --force-recreate --wait --wait-timeout 180 "$service"; then
                    warn "${service} failed its health gate"
                    rollback_compose
                    die "orchestrator replacement failed; the tier was not touched"
                fi
                ;;
            setup-prod)
                if ! compose up -d --no-build --no-deps --force-recreate "$service"; then
                    warn "${service} failed to start"
                    rollback_compose
                    die "setup replacement failed; the tier was not touched"
                fi
                ;;
            *)
                die "unknown Compose-owned target: ${service}"
                ;;
        esac
    done
}

confirm() {
    [ "$ASSUME_YES" -eq 1 ] && return 0
    printf 'Replace the Compose-owned services and the tier images now? [y/N] '
    local answer
    read -r answer || answer=""
    case "$answer" in
        y | Y | yes | YES) return 0 ;;
        *) die "aborted; nothing was replaced" ;;
    esac
}

upgrade() {
    log "Platform upgrade (project ${PROJECT_NAME})"

    if manifest_configured; then
        resolve_release
    fi

    # Print the plan first, so a failure halfway is never a surprise and --dry-run
    # is a real preview.
    build_compose_plan
    build_plan
    local plan service image
    if [ "${DEPLOYER_RESOLVED_RELEASE:-0}" = "1" ]; then
        printf '  %-28s %s (%s)\n' "release" \
            "${DEPLOYER_RELEASE_VERSION}" "${DEPLOYER_IMAGE_SOURCE}"
    fi
    if [ "${#COMPOSE_TARGETS[@]}" -gt 0 ]; then
        for plan in "${COMPOSE_TARGETS[@]}"; do
            IFS='|' read -r service image _ <<<"$plan"
            printf '  %-28s %s (compose)\n' "$service" "$image"
        done
    fi
    for plan in "${PLAN[@]}"; do
        service=${plan%%|*}
        image=${plan#*|}
        printf '  %-28s %s\n' "$service" "$image"
    done

    if [ "$DRY_RUN" -eq 1 ]; then
        take_verified_backup
        report_pending_migrations
        schema_compatibility_gate
        pull_compose_images
        log "Dry run complete — no snapshot taken and no image replaced"
        return
    fi

    confirm
    take_verified_backup
    report_pending_migrations
    schema_compatibility_gate

    # Backup is verified. Pull and retag BEFORE replacing anything, so a bad
    # reference aborts with the old stack still serving.
    pull_compose_images
    apply_compose_targets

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
            die "tier upgrade rolled back. The Compose-owned services were already replaced and are not rolled back here; the database was not restored (snapshot: ${BACKUP_DIR}, restore with scripts/restore.sh)"
        fi
        UPDATED+=("$service")
    done

    log "Upgrade complete — ${#COMPOSE_TARGETS[@]} Compose-owned and ${#UPDATED[@]} tier service(s) updated and healthy"
}

preflight
upgrade
