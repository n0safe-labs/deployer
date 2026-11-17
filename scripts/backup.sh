#!/usr/bin/env bash
# =====================================================================
# Platform backup — phase 1 of OPS-013 (local snapshot, no registry).
#
# Produces one directory per run:
#
#   backups/<UTC timestamp>[-label]/
#     postgres-<db>.dump     logical pg_dump (custom format)
#     <volume>.tgz          node_config SQLite, uploads, Redis, ingress config,
#                           mesh identity/roster
#     manifest.env           what was taken, and with which database image
#     SHA256SUMS             integrity of everything above
#
# The Postgres DATA DIRECTORY is deliberately not copied: a live cluster's
# files cannot be captured consistently. The logical dump is the restore unit.
#
# LIMITS (phase 1, see the roadmap):
#   - manual only: no scheduler, no off-node destination, no encryption, no
#     retention. Those are OPS-015/016 and need a registry/destination.
#   - Redis is tarred while it runs: quiesce writes for the strictest result.
# =====================================================================
set -euo pipefail
shopt -s nullglob
# The snapshot contains the platform secret and every sealed value: keep the
# directory and everything in it owner-only from the first byte written.
umask 077

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
PRODUCT_DIR=$(cd -- "${SCRIPT_DIR}/.." && pwd)

PROJECT_NAME=${COMPOSE_PROJECT_NAME:-nextjs-nestjs}
OUT_ROOT="${BACKUP_DIR:-${PRODUCT_DIR}/backups}"
LABEL=""
QUIET=0
ALLOW_PARTIAL=0
HELPER_IMAGE=${BACKUP_HELPER_IMAGE:-alpine:3.20}
POSTGRES_VOLUME=deployer_postgres_data

log() { [ "$QUIET" -eq 1 ] || printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() {
    printf '\033[1;31merror\033[0m %s\n' "$*" >&2
    exit 1
}

usage() {
    cat <<'EOF'
Usage: scripts/backup.sh [--project NAME] [--out DIR] [--label NAME] [--quiet] [--allow-partial]

Writes a restorable snapshot of this node's platform state: the global Postgres
dump, the mesh roster, and the secrets store (`node_config`). Requires Docker and
a running platform. Restore with scripts/restore.sh <snapshot-dir>.

The self-check runs `restore.sh --verify-only` before reporting success, so a
snapshot whose checksums do not verify is a FAILED backup, not an artifact.
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --project) PROJECT_NAME=${2:?"--project needs a value"}; shift 2 ;;
        --project=*) PROJECT_NAME=${1#*=}; shift ;;
        --out) OUT_ROOT=${2:?"--out needs a value"}; shift 2 ;;
        --out=*) OUT_ROOT=${1#*=}; shift ;;
        --label) LABEL=${2:?"--label needs a value"}; shift 2 ;;
        --label=*) LABEL=${1#*=}; shift ;;
        --quiet) QUIET=1; shift ;;
        --allow-partial) ALLOW_PARTIAL=1; shift ;;
        -h | --help) usage; exit 0 ;;
        *) die "unknown argument: $1 (try --help)" ;;
    esac
done

command -v docker >/dev/null 2>&1 || die "docker is required"
docker info >/dev/null 2>&1 || die "cannot talk to the docker daemon"

find_pg_container() {
    local id
    id=$(docker ps -q --filter 'name=deployer-postgres' | head -1)
    [ -n "$id" ] || id=$(docker ps -q --filter 'name=global-db' | head -1)
    printf '%s' "$id"
}

pg_env() {
    docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$1" |
        sed -n "s/^$2=//p" | tail -1
}

PG=$(find_pg_container)
[ -n "$PG" ] ||
    die "no running Postgres container (deployer-postgres / global-db) — start the platform first, a snapshot without the database is false safety"

PG_DB=$(pg_env "$PG" POSTGRES_DB)
PG_USER=$(pg_env "$PG" POSTGRES_USER)
PG_IMAGE=$(docker inspect -f '{{.Config.Image}}' "$PG")
[ -n "$PG_DB" ] || die "cannot read POSTGRES_DB from container ${PG}"
[ -n "$PG_USER" ] || die "cannot read POSTGRES_USER from container ${PG}"

STAMP=$(date -u +%Y%m%dT%H%M%SZ)
# A label is a filename component; never let it escape the backup root.
LABEL=${LABEL//[^A-Za-z0-9._-]/_}
DEST="${OUT_ROOT}/${STAMP}${LABEL:+-${LABEL}}"
mkdir -p "$DEST"
chmod 700 "$DEST"
case "$DEST" in
    /*) ;;
    *) DEST="$(cd -- "$DEST" && pwd)" ;;
esac

log "Snapshot ${DEST}"

# ── Postgres: logical dump ─────────────────────────────────────────────────
# `-u postgres` uses the image's local trust auth, so no credential is read or
# written. The fallback covers an image without that user.
DUMP="${DEST}/postgres-${PG_DB}.dump"
if docker exec -u postgres "$PG" pg_dump -Fc -d "$PG_DB" >"${DUMP}.tmp" 2>/dev/null; then
    mv "${DUMP}.tmp" "$DUMP"
else
    rm -f "${DUMP}.tmp"
    log "pg_dump as postgres failed; retrying with the container's own user"
    docker exec -e PGPASSWORD="$(pg_env "$PG" POSTGRES_PASSWORD)" \
        "$PG" pg_dump -U "$PG_USER" -Fc -d "$PG_DB" >"${DUMP}.tmp" ||
        die "pg_dump failed"
    mv "${DUMP}.tmp" "$DUMP"
fi
[ -s "$DUMP" ] || die "pg_dump produced an empty dump"

# ── Named volumes ──────────────────────────────────────────────────────────
# Sockets-only volumes (node-agent run/admin) are excluded: they hold no state.
# `SECRETS_VOLUME` carries `node_config` (the platform secret every sealed value
# opens under); `MESH_VOLUME` carries the node identity and mesh roster. They are
# REQUIRED: a snapshot without them restores a platform whose secrets are dead,
# which is exactly the false safety this command exists to prevent.
SECRETS_VOLUME="${PROJECT_NAME}_api_local_db_data_prod"
MESH_VOLUME="deployer-node-agent-data"
VOLUME_CANDIDATES=(
    "$SECRETS_VOLUME"
    "${PROJECT_NAME}_api_uploads_prod"
    "${PROJECT_NAME}-redis-data"
    "deployer-traefik-config"
    "$MESH_VOLUME"
)
INCLUDED=()
for volume in "${VOLUME_CANDIDATES[@]}"; do
    if ! docker volume inspect "$volume" >/dev/null 2>&1; then
        case "$volume" in
            "$SECRETS_VOLUME")
                if [ "$ALLOW_PARTIAL" -eq 1 ]; then
                    log "WARNING: required volume ${volume} is absent (--allow-partial): sealed values will NOT be restorable"
                else
                    die "required volume ${volume} is absent — refusing to write a snapshot that cannot open the platform's sealed values; use --allow-partial to take it anyway"
                fi
                ;;
            "$MESH_VOLUME")
                # A single-node install that never joined a mesh has no roster to
                # capture. Say so: an empty roster is not the same as a missing one.
                log "WARNING: mesh roster volume ${volume} is absent — no roster is captured (single-node install, or the node agent never ran)"
                ;;
            *)
                log "skip ${volume} (not present)"
                ;;
        esac
        continue
    fi
    log "Archiving ${volume}"
    docker run --rm \
        -v "${volume}:/data:ro" \
        -v "${DEST}:/backup" \
        "$HELPER_IMAGE" tar -C /data -czf "/backup/${volume}.tgz" . ||
        die "could not archive volume ${volume}"
    INCLUDED+=("$volume")
done

# ── Manifest + checksums ───────────────────────────────────────────────────
cat >"${DEST}/manifest.env" <<EOF
CREATED_AT=$(date -u +%Y-%m-%dT%H:%M:%SZ)
HOSTNAME=$(hostname)
PROJECT=${PROJECT_NAME}
PG_DATABASE=${PG_DB}
PG_USER=${PG_USER}
PG_DUMP=postgres-${PG_DB}.dump
PG_IMAGE=${PG_IMAGE}
PG_VOLUME=${POSTGRES_VOLUME}
VOLUMES=${INCLUDED[*]:-}
MESH_ROSTER_VOLUME=${MESH_VOLUME}
SECRETS_VOLUME=${SECRETS_VOLUME}
EOF

(
    cd "$DEST"
    # `manifest.env` is listed too: a corrupted manifest would point a restore
    # at the wrong database, which is as bad as a corrupted dump.
    sha256sum ./*.dump ./*.tgz manifest.env >SHA256SUMS
)

# A snapshot nobody verified is not a backup. `--verify-only` checks the same
# checksums the restore will, so a corrupt artifact makes THIS command fail.
"${SCRIPT_DIR}/restore.sh" "$DEST" --verify-only >/dev/null ||
    die "snapshot written but its checksums do not verify: ${DEST}"

BYTES=$(du -sk "$DEST" | awk '{print $1}')
log "Backup complete (checksums verified): ${DEST} (${BYTES} KB)"
log "Included: ${PG_DB} dump, ${INCLUDED[*]:-no volumes}"
log "Secrets: ${SECRETS_VOLUME} (node_config/platform secret) · mesh roster: ${MESH_VOLUME}"
log "Not included: the live Postgres data directory (logical dump only), off-node copy, encryption, retention"
printf '%s\n' "$DEST"
