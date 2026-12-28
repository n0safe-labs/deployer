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
#   - no firewall changes (it reports the rules ufw is missing and the exact
#     command for each, see `--help` and docs/runbooks/firewall.md);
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
#   --firewall-check
#                 report missing ufw rules for the mesh (UDP 51820) and the
#                 `direct` edge (TCP 80/443), then exit non-zero if any is
#                 missing. Never changes the firewall.
#   --env-file P  deployment env file (default: <product>/.env)
# =====================================================================
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=scripts/lib/firewall.sh
. "${SCRIPT_DIR}/lib/firewall.sh"
PRODUCT_DIR=$(cd -- "${SCRIPT_DIR}/.." && pwd)
COMPOSE_FILE="${PRODUCT_DIR}/infra/docker/compose/docker-compose.prod.yml"
ENV_FILE="${PRODUCT_DIR}/.env"
BACKUP_DIR="${PRODUCT_DIR}/backups"

PROJECT_NAME=""
DRY_RUN=0
FORCE_BUILD=0
SKIP_BACKUP=0
CHECK_ONLY=0
FIREWALL_CHECK=0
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
Deployer installer

Usage: scripts/install.sh [options]

Options:
  --project NAME   compose project name (default: COMPOSE_PROJECT_NAME, else nextjs-nestjs)
  --build          build images from this checkout instead of pulling registry images
  --no-backup      do not snapshot an existing install before `up`
  --dry-run        print the commands without executing them
  --check          preflight + release/.env + compose validation only, then exit
  --firewall-check report missing ufw rules for the mesh (UDP 51820, TCP 3106 on
                   the mesh interface) and the direct edge (TCP 80/443); exits
                   non-zero if one is missing, never changes the firewall
  --env-file PATH  deployment env file (default: <product>/.env)
  -h, --help       this text

Images: set DEPLOYER_SVC_ORCHESTRATOR_IMAGE, DEPLOYER_SETUP_IMAGE,
DEPLOYER_BFF_IMAGE, DEPLOYER_SVC_{HEALTH,IDENTITY,PROJECT,FLEET,RUNTIME,JOBS,AGENT}_IMAGE,
DEPLOYER_WORKER_{EXECUTION,DELIVERY,MAINTENANCE,RECONCILIATION}_IMAGE,
DEPLOYER_WEB_IMAGE, DEPLOYER_DOC_IMAGE and NODE_AGENT_IMAGE to pull a release.
With any of them unset the installer builds from the checkout (`--build`).

A signed release is resolved before the .env image tags are read when
DEPLOYER_RELEASE_MANIFEST_URL is set (in the environment or the env file).
scripts/resolve-release.ts verifies the manifest/channel index with
@deployer/release and the image variables below come from its output. Without a
manifest, the installer keeps the .env behavior unchanged. Production fails
closed when the manifest, verification key, signature or a digest is missing.
Setup has no `image:` key in the tracked Compose file: when
DEPLOYER_SETUP_IMAGE is set the installer pulls it and retags it to
<project>-setup-prod:latest, which is the tag Compose uses. That keeps
`docker compose up -d --no-build` working without editing Compose.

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
        --firewall-check) FIREWALL_CHECK=1; shift ;;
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
            if [ -n "$(ss -ltnH "sport = :${port}" 2>/dev/null)" ]; then
                warn "TCP ${port} is already in use — the stack will fail to bind it unless the other process is stopped"
            fi
        done
    else
        warn "ss not found; skipping the TCP port checks"
    fi

    if [ ! -d /sys/module/wireguard ] && ! modinfo wireguard >/dev/null 2>&1; then
        warn "kernel WireGuard is not available; the mesh will fall back to a host interface and this node will not join peers"
    fi

    # NET-046: every missing rule is named with the exact command. The installer
    # never changes the firewall; it reports and continues (a single node runs
    # without the mesh, and the `direct` edge is chosen later in the wizard).
    # `--firewall-check` turns the same report into a refusal for `doctor`.
    if command -v ufw >/dev/null 2>&1; then
        local ufw_status
        ufw_status=$(ufw status 2>/dev/null || true)
        if grep -q '^Status: active' <<<"$ufw_status"; then
            log "Firewall (ufw)"
            if ! firewall_report all <<<"$ufw_status"; then
                warn "rules are missing (above). This install continues; the mesh and the direct edge stay unreachable until they are added."
            fi
        else
            log "ufw is installed but inactive; no rules to check"
        fi
    else
        warn "no ufw found; if another firewall is active, allow udp/51820 (mesh), tcp/3106 on the mesh interface (peer door) and tcp/80 + tcp/443 (direct edge) — see docs/runbooks/firewall.md"
    fi

    [ -f "$COMPOSE_FILE" ] || die "compose file not found: $COMPOSE_FILE"
}

# `--firewall-check`: the same report, but the answer is a verdict. Read-only.
firewall_check() {
    if ! command -v ufw >/dev/null 2>&1; then
        warn "no ufw found; cannot verify rules. Allow udp/51820, tcp/3106 on the mesh interface (peer door) and tcp/80 + tcp/443 in whatever firewall is active (nftables, iptables or a cloud security group)."
        return 1
    fi

    local ufw_status
    ufw_status=$(ufw status 2>/dev/null || true)
    if ! grep -q '^Status: active' <<<"$ufw_status"; then
        warn "ufw is not active; cannot verify rules (check nftables, iptables or the cloud security group)"
        return 1
    fi

    log "Firewall (ufw)"
    if firewall_report all <<<"$ufw_status"; then
        log "Every required rule is present"
        return 0
    fi

    warn "firewall rules are missing — add the commands above (and check the cloud security group)"
    return 1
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

# URL-safe, so the claim URL can carry it in a query string without escaping.
random_token() {
    if command -v openssl >/dev/null 2>&1; then
        openssl rand -hex 24
    else
        head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'
    fi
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
    # SETUP-003: one-time claim token. Kept on a re-run, like every other secret,
    # so a retried install still prints the SAME working claim URL.
    grep -q '^SETUP_CLAIM_TOKEN=' "$ENV_FILE" 2>/dev/null ||
        append_env SETUP_CLAIM_TOKEN "$(random_token)"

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

# ── signed release resolution ──────────────────────────────────────────────
# The manifest is the source of truth when one is configured. The resolver
# returns the same DEPLOYER_*_IMAGE names the Compose stack already reads, so
# the rest of this installer is unchanged. With no manifest the .env behavior
# below is preserved byte for byte.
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

# Process environment wins; the deployment env file supplies the value when
# the variable is unset. (Image variables are handled by image_ref, because a
# resolved release must override stale tags already written to .env.)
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
        die "a manifest-driven install needs bun on PATH to verify the signed release; unset DEPLOYER_RELEASE_MANIFEST_URL to keep using .env image tags"
    export_release_env
    log "Resolving release from $(release_env_value DEPLOYER_RELEASE_MANIFEST_URL)"
    local output
    output=$(bun --bun "${SCRIPT_DIR}/resolve-release.ts") ||
        die "release resolution failed; no image was pulled and nothing was started"
    # `set -a` exports the assignments so `docker compose --env-file` sees the
    # resolved values (shell environment wins over the env file in Compose).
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

# ── image pull ─────────────────────────────────────────────────────────────
IMAGE_VARS=(
    DEPLOYER_SVC_ORCHESTRATOR_IMAGE
    DEPLOYER_SETUP_IMAGE
    DEPLOYER_BFF_IMAGE
    DEPLOYER_SVC_HEALTH_IMAGE
    DEPLOYER_SVC_IDENTITY_IMAGE
    DEPLOYER_SVC_PROJECT_IMAGE
    DEPLOYER_SVC_FLEET_IMAGE
    DEPLOYER_SVC_RUNTIME_IMAGE
    DEPLOYER_SVC_JOBS_IMAGE
    DEPLOYER_SVC_AGENT_IMAGE
    DEPLOYER_WORKER_EXECUTION_IMAGE
    DEPLOYER_WORKER_DELIVERY_IMAGE
    DEPLOYER_WORKER_MAINTENANCE_IMAGE
    DEPLOYER_WORKER_RECONCILIATION_IMAGE
    DEPLOYER_WEB_IMAGE
    DEPLOYER_DOC_IMAGE
    NODE_AGENT_IMAGE
)

# The tracked setup Compose file has only a `build:` block, so Compose names its
# image `<project>-setup-prod:latest`. A registry release is pulled and retagged
# to that name; this is the only Compose-compatibility step the installer adds.
setup_compose_image() {
    printf '%s-setup-prod:latest' "$PROJECT_NAME"
}

image_ref() {
    local value
    if [ "${DEPLOYER_RESOLVED_RELEASE:-0}" = "1" ]; then
        # A verified release wins over any stale image tag in .env.
        value=${!1:-}
        [ -n "$value" ] || value=$(env_get "$1")
    else
        value=$(env_get "$1")
        [ -n "$value" ] || value=${!1:-}
    fi
    printf '%s' "$value"
}

print_resolved_images() {
    [ "${DEPLOYER_RESOLVED_RELEASE:-0}" = "1" ] || return 0
    log "Resolved release images (${DEPLOYER_IMAGE_SOURCE}, ${DEPLOYER_RELEASE_VERSION})"
    local var
    for var in "${IMAGE_VARS[@]}"; do
        printf '  %-34s %s\n' "$var" "$(image_ref "$var")"
    done
    printf '  %-34s %s\n' "DEPLOYER_SCANNER_RUNNER_IMAGE" \
        "$(image_ref DEPLOYER_SCANNER_RUNNER_IMAGE)"
}

all_images_set() {
    local var
    for var in "${IMAGE_VARS[@]}"; do
        [ -n "$(image_ref "$var")" ] || return 1
    done
}

retag_setup_image() {
    local ref
    ref=$(image_ref DEPLOYER_SETUP_IMAGE)
    [ -n "$ref" ] || return 0
    log "Tagging ${ref} as $(setup_compose_image) (setup has no image: in Compose)"
    run docker tag "$ref" "$(setup_compose_image)" ||
        die "could not retag the setup image; refusing to start with a missing setup image"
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
    retag_setup_image
}

compose() {
    # No `--project-directory`: the compose file's `extends` paths and build
    # contexts are relative to its own directory, and overriding the project
    # directory re-resolves them against the repo root (it breaks `extends`).
    #
    # The prod stack consumes the console image as `MANAGED_WEB_APP_IMAGE`
    # (producer + orchestrator env), while the release variable is
    # `DEPLOYER_WEB_IMAGE`. Bridge them here so `--no-build` cannot fall back
    # to a local tag that no release pulled.
    local web_image
    web_image=$(image_ref MANAGED_WEB_APP_IMAGE)
    [ -n "$web_image" ] || web_image=$(image_ref DEPLOYER_WEB_IMAGE)
    MANAGED_WEB_APP_IMAGE="$web_image" \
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
if [ "$FIREWALL_CHECK" -eq 1 ]; then
    firewall_check || die "the firewall check failed (see the missing rules above)"
    exit 0
fi

preflight
ensure_env
[ -n "$PROJECT_NAME" ] || PROJECT_NAME=nextjs-nestjs

if [ "$FORCE_BUILD" -eq 1 ]; then
    log "Skipping release resolution (--build)"
elif manifest_configured; then
    resolve_release
fi

if [ "$DRY_RUN" -eq 1 ]; then
    print_resolved_images
fi

log "Validating ${COMPOSE_FILE}"
if [ "$DRY_RUN" -eq 1 ]; then
    printf '+ docker compose --project-name %s --env-file %s -f %s --profile all config -q\n' \
        "$PROJECT_NAME" "$ENV_FILE" "$COMPOSE_FILE"
else
    compose config -q
fi

if [ "$CHECK_ONLY" -eq 1 ]; then
    log "Check complete — host preflight, release resolution, env and compose are valid (nothing was started)"
    exit 0
fi

backup_existing

if [ "$FORCE_BUILD" -eq 1 ] || release_requires_build || ! all_images_set; then
    if [ "$FORCE_BUILD" -eq 0 ] && ! release_requires_build; then
        warn "not every DEPLOYER_*_IMAGE is set; building from ${PRODUCT_DIR}"
    fi
    if release_requires_build; then
        log "Release source is local-build; building from ${PRODUCT_DIR}"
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
claim_token=$(env_get SETUP_CLAIM_TOKEN)
claim_query=""
[ -z "$claim_token" ] || claim_query="?claim=${claim_token}"

compose ps || true
cat <<EOF

The setup wizard binds 127.0.0.1:80 until the platform owns the ingress.
From your workstation:

    sudo ssh -N -L 80:127.0.0.1:80 <user>@<this-host>

then open this claim URL in the browser (single use — it authorises THIS
onboarding run; the wizard refuses an unclaimed trigger and probe):

    http://${wizard_host}/${claim_query}

If you lose the link, the token is in \`.env\` as SETUP_CLAIM_TOKEN (or the
environment/installer output); the setup log masks it as \`?claim=<redacted>\`
and shows only its source and a short fingerprint.

Watch the run:
    docker compose --env-file ${ENV_FILE} -f ${COMPOSE_FILE} logs -f setup-prod

After the wizard finishes, pin Postgres to the node that owns its volume:
    ${SCRIPT_DIR}/pin-postgres-placement.sh

Backups:
    ${SCRIPT_DIR}/backup.sh          # see docs/runbooks/backup-restore.md
EOF
