#!/usr/bin/env bash
# =====================================================================
# Deployer installer (OPS-006).
#
# Preflight → generate the deployment's own secrets → pull (or build) the
# images → `docker compose up` → print the wizard's claim/access instructions.
#
# WHAT IT DELIBERATELY DOES NOT DO
#   - no `apt-get install` / `apt-get upgrade` (the host's packages are not
#     ours to change mid-install);
#   - no firewall changes (it PRINTS the rules ufw needs, see `--help`);
#   - no image registry credentials, no `down -v`, no volume deletion.
#
# IDEMPOTENT: `.env` is created once and never rewritten; secrets already
# present are kept (a changed AUTH_SECRET makes every sealed value unreadable),
# and a re-run simply re-validates, re-pulls and re-converges the stack.
#
# USAGE
#   scripts/install.sh [--project NAME] [--build] [--no-backup] [--dry-run]
#                     [--check] [--env-file PATH]
#
#   --build       build the images from this checkout instead of pulling them
#                 (the default when the DEPLOYER_*_IMAGE variables are unset)
#   --no-backup   skip the pre-upgrade snapshot of an existing install
#   --dry-run     print every command without changing the host
#   --check       preflight + create/validate .env + validate compose, then exit
#                 (no pull, no backup, no `up`; a safe second run for CI)
#   --env-file P  deployment env file (default: <product>/.env)
# =====================================================================
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
PRODUCT_DIR=$(cd -- "${SCRIPT_DIR}/.." && pwd)
COMPOSE_FILE="${PRODUCT_DIR}/infra/docker/compose/docker-compose.prod.yml"
ENV_FILE="${PRODUCT_DIR}/.env"
BACKUP_DIR="${PRODUCT_DIR}/backups"

PROJECT_NAME=""
DRY_RUN=0
FORCE_BUILD=0
SKIP_BACKUP=0
CHECK_ONLY=0

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m warn\033[0m %s\n' "$*" >&2; }
die() {
    printf '\033[1;31merror\033[0m %s\n' "$*" >&2
    exit 1
}

usage() {
    cat <<'EOF'
Deployer installer

Usage: scripts/install.sh [options]

Options:
  --project NAME   compose project name (default: COMPOSE_PROJECT_NAME, else nextjs-nestjs)
  --build          build images from this checkout instead of pulling registry images
  --no-backup      do not snapshot an existing install before `up`
  --dry-run        print the commands without executing them
  --check          preflight + .env + compose validation only, then exit
  --env-file PATH  deployment env file (default: <product>/.env)
  -h, --help       this text

Images: set DEPLOYER_BFF_IMAGE, DEPLOYER_SVC_{HEALTH,IDENTITY,PROJECT,FLEET,RUNTIME}_IMAGE,
DEPLOYER_WEB_IMAGE, DEPLOYER_DOC_IMAGE and NODE_AGENT_IMAGE to pull a release.
With any of them unset the installer builds from the checkout (`--build`).

The bootstrap ingress binds 127.0.0.1:80 on purpose: reach the wizard through an
SSH tunnel until the platform owns the ingress. See docs/runbooks/install.md.
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --project) PROJECT_NAME=${2:?"--project needs a value"}; shift 2 ;;
        --project=*) PROJECT_NAME=${1#*=}; shift ;;
        --build) FORCE_BUILD=1; shift ;;
        --no-backup) SKIP_BACKUP=1; shift ;;
        --dry-run) DRY_RUN=1; shift ;;
        --check) CHECK_ONLY=1; shift ;;
        --env-file) ENV_FILE=${2:?"--env-file needs a value"}; shift 2 ;;
        --env-file=*) ENV_FILE=${1#*=}; shift ;;
        --join) die "--join is reserved for OPS-007 and is not implemented yet" ;;
        -h | --help) usage; exit 0 ;;
        *) die "unknown argument: $1 (try --help)" ;;
    esac
done

run() {
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '+ %s\n' "$*"
    else
        "$@"
    fi
}

# ── preflight ──────────────────────────────────────────────────────────────
preflight() {
    log "Preflight"
    command -v docker >/dev/null 2>&1 || die "docker is not installed"
    docker compose version >/dev/null 2>&1 ||
        die "docker compose v2 is required (the 'docker-compose' v1 binary is not supported)"
    docker info >/dev/null 2>&1 ||
        die "cannot talk to the docker daemon (is it running? is this user in the 'docker' group?)"

    if [ -r /etc/os-release ]; then
        # shellcheck disable=SC1091
        . /etc/os-release
        log "Host: ${PRETTY_NAME:-unknown}"
    fi

    local mem_mb=0 avail_gb=0
    if [ -r /proc/meminfo ]; then
        mem_mb=$(awk '/^MemTotal:/ {print int($2 / 1024)}' /proc/meminfo)
    fi
    avail_gb=$(df -Pk "$PRODUCT_DIR" | awk 'NR == 2 {print int($4 / 1048576)}')
    [ "${mem_mb:-0}" -ge 2048 ] || warn "only ${mem_mb} MB RAM (2048 MB recommended)"
    [ "${avail_gb:-0}" -ge 10 ] || warn "only ${avail_gb} GB free on ${PRODUCT_DIR} (10 GB recommended)"

    if command -v ss >/dev/null 2>&1; then
        local port
        for port in 80 443 2377 7946 4789; do
            if ss -ltnH "sport = :${port}" 2>/dev/null | grep -q .; then
                warn "TCP ${port} is already in use — the stack will fail to bind it unless the other process is stopped"
            fi
        done
    else
        warn "ss not found; skipping the TCP port checks"
    fi

    if [ ! -d /sys/module/wireguard ] && ! modinfo wireguard >/dev/null 2>&1; then
        warn "kernel WireGuard is not available; the mesh will fall back to a host interface and this node will not join peers"
    fi

    if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q '^Status: active'; then
        cat >&2 <<'EOF'
ufw is active. This node needs (allow them yourself — the installer changes no firewall):
  ufw allow 80/tcp
  ufw allow 443/tcp
  ufw allow 2377/tcp
  ufw allow 7946/tcp
  ufw allow 7946/udp
  ufw allow 4789/udp
  ufw allow 51820/udp
EOF
    fi

    [ -f "$COMPOSE_FILE" ] || die "compose file not found: $COMPOSE_FILE"
}

# ── secrets and .env ───────────────────────────────────────────────────────
env_get() {
    [ -f "$ENV_FILE" ] || return 0
    sed -n "s/^$1=//p" "$ENV_FILE" | tail -1
}

random_secret() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -base64 48 | tr -d '\n'
    else
        head -c 48 /dev/urandom | base64 | tr -d '\n'
    fi
}

# The onboarding claim: proof the caller opened the URL this script printed.
# Derived from AUTH_SECRET (a per-install secret) so it needs no extra `.env`
# key and no plaintext row. Must match `deriveSetupClaimToken` in
# apps/api/shared/src/core/modules/setup/setup-claim.ts — same context string,
# same first 32 hex characters.
setup_claim_token() {
    local auth
    auth=$(env_get AUTH_SECRET)
    [ -n "$auth" ] ||
        die "AUTH_SECRET is missing from ${ENV_FILE}; it is what the setup claim is derived from"
    command -v openssl >/dev/null 2>&1 ||
        die "openssl is required to print the setup claim URL (install openssl and re-run)"
    printf '%s' 'deployer/setup-claim/v1' |
        openssl dgst -sha256 -hmac "$auth" -hex 2>/dev/null |
        awk '{print substr($NF, 1, 32)}'
}

append_env() {
    local key=$1 value=$2
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '+ echo %s=<generated> >> %s\n' "$key" "$ENV_FILE"
        return
    fi
    printf '%s=%s\n' "$key" "$value" >>"$ENV_FILE"
    log "Generated ${key} in ${ENV_FILE}"
}

ensure_env() {
    log "Deployment environment"
    if [ -f "$ENV_FILE" ]; then
        log "Keeping existing .env (secrets are never rotated by a re-run)"
    else
        if [ "$DRY_RUN" -eq 0 ]; then
            (umask 077 && : >"$ENV_FILE")
        fi
    fi

    [ -n "$PROJECT_NAME" ] || PROJECT_NAME=$(env_get COMPOSE_PROJECT_NAME)
    if [ -n "$PROJECT_NAME" ]; then
        existing_project=$(env_get COMPOSE_PROJECT_NAME)
        if [ -n "$existing_project" ] && [ "$existing_project" != "$PROJECT_NAME" ]; then
            warn "--project ${PROJECT_NAME} ignored: .env already sets COMPOSE_PROJECT_NAME=${existing_project}"
            PROJECT_NAME=$existing_project
        fi
    fi
    [ -n "$PROJECT_NAME" ] || PROJECT_NAME=${COMPOSE_PROJECT_NAME:-nextjs-nestjs}

    grep -q '^COMPOSE_PROJECT_NAME=' "$ENV_FILE" 2>/dev/null ||
        append_env COMPOSE_PROJECT_NAME "$PROJECT_NAME"
    grep -q '^AUTH_SECRET=' "$ENV_FILE" 2>/dev/null ||
        append_env AUTH_SECRET "$(random_secret)"
    grep -q '^MANAGED_GLOBAL_DB_PASSWORD=' "$ENV_FILE" 2>/dev/null ||
        append_env MANAGED_GLOBAL_DB_PASSWORD "$(random_secret)"

    local auth
    auth=$(env_get AUTH_SECRET)
    if [ "$DRY_RUN" -eq 0 ]; then
        [ "${#auth}" -ge 32 ] ||
            die "AUTH_SECRET in .env is shorter than 32 characters; set a strong value (openssl rand -base64 48)"
        case "$auth" in
            adminadmin | fallback-auth-secret | changeme | change-me | deployer | secret)
                die "AUTH_SECRET in .env is a known placeholder; replace it with a real secret"
                ;;
        esac
    fi
}

# ── image pull ─────────────────────────────────────────────────────────────
IMAGE_VARS=(
    DEPLOYER_BFF_IMAGE
    DEPLOYER_SVC_HEALTH_IMAGE
    DEPLOYER_SVC_IDENTITY_IMAGE
    DEPLOYER_SVC_PROJECT_IMAGE
    DEPLOYER_SVC_FLEET_IMAGE
    DEPLOYER_SVC_RUNTIME_IMAGE
    DEPLOYER_WEB_IMAGE
    DEPLOYER_DOC_IMAGE
    NODE_AGENT_IMAGE
)

image_ref() {
    local value
    value=$(env_get "$1")
    printf '%s' "${value:-${!1:-}}"
}

all_images_set() {
    local var
    for var in "${IMAGE_VARS[@]}"; do
        [ -n "$(image_ref "$var")" ] || return 1
    done
}

pull_images() {
    local var ref pids=()
    for var in "${IMAGE_VARS[@]}"; do
        ref=$(image_ref "$var")
        [ -n "$ref" ] || continue
        log "Pulling ${var}=${ref}"
        if [ "$DRY_RUN" -eq 1 ]; then
            printf '+ docker pull %s\n' "$ref"
            continue
        fi
        docker pull "$ref" &
        pids+=("$!")
    done
    if [ "${#pids[@]}" -gt 0 ]; then
        local pid
        for pid in "${pids[@]}"; do
            wait "$pid" || die "an image pull failed (see the output above)"
        done
    fi
}

compose() {
    # No `--project-directory`: the compose file's `extends` paths and build
    # contexts are relative to its own directory, and overriding the project
    # directory re-resolves them against the repo root (it breaks `extends`).
    docker compose \
        --project-name "$PROJECT_NAME" \
        --env-file "$ENV_FILE" \
        -f "$COMPOSE_FILE" \
        --profile all "$@"
}

# ── pre-upgrade snapshot ───────────────────────────────────────────────────
backup_existing() {
    if [ "$SKIP_BACKUP" -eq 1 ] || [ "$DRY_RUN" -eq 1 ]; then
        return
    fi
    if ! docker volume inspect "${PROJECT_NAME}_api_local_db_data_prod" >/dev/null 2>&1; then
        return
    fi
    # Nothing to snapshot when the database is not running: the volume already
    # holds the state and an empty dump would be the false safety this avoids.
    if [ -z "$(docker ps -q --filter 'name=deployer-postgres' | head -1)" ]; then
        warn "existing node state found but Postgres is not running; skipping the pre-upgrade backup"
        return
    fi
    log "Existing install found — writing a snapshot first"
    "${SCRIPT_DIR}/backup.sh" --project "$PROJECT_NAME" --out "$BACKUP_DIR" --label pre-install ||
        die "pre-upgrade backup failed; refusing to overwrite state (re-run with --no-backup to skip it)"
}

# ── main ───────────────────────────────────────────────────────────────────
preflight
ensure_env
[ -n "$PROJECT_NAME" ] || PROJECT_NAME=nextjs-nestjs

log "Validating ${COMPOSE_FILE}"
if [ "$DRY_RUN" -eq 1 ]; then
    printf '+ docker compose --project-name %s --env-file %s -f %s --profile all config -q\n' \
        "$PROJECT_NAME" "$ENV_FILE" "$COMPOSE_FILE"
else
    compose config -q
fi

if [ "$CHECK_ONLY" -eq 1 ]; then
    log "Check complete — host preflight, .env and compose are valid (nothing was started)"
    exit 0
fi

backup_existing

if [ "$FORCE_BUILD" -eq 1 ] || ! all_images_set; then
    if [ "$FORCE_BUILD" -eq 0 ]; then
        warn "not every DEPLOYER_*_IMAGE is set; building from ${PRODUCT_DIR}"
    fi
    log "Building and starting the platform"
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '+ docker compose ... up -d --build\n'
    else
        compose up -d --build
    fi
else
    pull_images
    log "Starting the platform"
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '+ docker compose ... up -d --no-build\n'
    else
        compose up -d --no-build
    fi
fi

if [ "$DRY_RUN" -eq 1 ]; then
    log "Dry run complete — nothing was changed"
    exit 0
fi

prefix=$(env_get DEPLOYER_PREFIX)
wizard_host="setup.deployer.localhost"
[ -z "$prefix" ] || wizard_host="setup.${prefix}.deployer.localhost"

claim_token=$(setup_claim_token)

compose ps || true
cat <<EOF

The setup wizard binds 127.0.0.1:80 until the platform owns the ingress.
From your workstation:

    sudo ssh -N -L 80:127.0.0.1:80 <user>@<this-host>

then open this URL (the claim token proves you ran this installer):

    http://${wizard_host}/?claim=${claim_token}

The token is required by the setup mutations and probes, and every /setup/*
mutation returns 409 once setup is complete. Open the URL above rather than
bookmarking the bare hostname.

Watch the run:
    docker compose --env-file ${ENV_FILE} -f ${COMPOSE_FILE} logs -f setup-prod

After the wizard finishes, pin Postgres to the node that owns its volume:
    ${SCRIPT_DIR}/pin-postgres-placement.sh

Backups:
    ${SCRIPT_DIR}/backup.sh          # see docs/runbooks/backup-restore.md
EOF
