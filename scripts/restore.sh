#!/usr/bin/env bash
# =====================================================================
# Platform restore — phase 1 of OPS-013.
#
# Restores a snapshot written by scripts/backup.sh onto a node whose platform
# is STOPPED. Intended for a fresh single node (disaster recovery), which is
# the only shape phase 1 promises.
#
# DESTRUCTIVE BY DESIGN: every volume in the snapshot is emptied and replaced,
# and the global database is recreated from the logical dump. `--yes` is
# required; `--verify-only` checks integrity without touching anything.
# =====================================================================
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
PRODUCT_DIR=$(cd -- "${SCRIPT_DIR}/.." && pwd)
COMPOSE_FILE="${PRODUCT_DIR}/infra/docker/compose/docker-compose.prod.yml"

HELPER_IMAGE=${BACKUP_HELPER_IMAGE:-alpine:3.20}
TEMP_CONTAINER=deployer-restore-db

SNAPSHOT=""
CONFIRM=0
VERIFY_ONLY=0
STOP_STACK=0

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() {
    printf '\033[1;31merror\033[0m %s\n' "$*" >&2
    exit 1
}

usage() {
    cat <<'EOF'
Usage: scripts/restore.sh <snapshot-dir> [--yes] [--verify-only] [--stop]

  --yes          required for a real restore (replaces volumes and the database)
  --verify-only  validate SHA256SUMS and print the manifest, change nothing
  --stop         stop the compose stack first (one-command disaster recovery)

Without --stop, stop the platform before restoring:
  docker compose -f infra/docker/compose/docker-compose.prod.yml --profile all down
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --yes) CONFIRM=1; shift ;;
        --verify-only) VERIFY_ONLY=1; shift ;;
        --stop) STOP_STACK=1; shift ;;
        -h | --help) usage; exit 0 ;;
        -*) die "unknown argument: $1 (try --help)" ;;
        *)
            [ -z "$SNAPSHOT" ] || die "only one snapshot directory may be given"
            SNAPSHOT=$1
            shift
            ;;
    esac
done

[ -n "$SNAPSHOT" ] || {
    usage >&2
    exit 1
}
[ -d "$SNAPSHOT" ] || die "snapshot directory not found: $SNAPSHOT"
SNAPSHOT=$(cd -- "$SNAPSHOT" && pwd)
[ -f "${SNAPSHOT}/manifest.env" ] || die "not a snapshot: manifest.env is missing"
[ -f "${SNAPSHOT}/SHA256SUMS" ] || die "not a snapshot: SHA256SUMS is missing"

command -v sha256sum >/dev/null 2>&1 || die "sha256sum is required"

log "Verifying checksums in ${SNAPSHOT}"
(cd "$SNAPSHOT" && sha256sum -c SHA256SUMS --quiet) ||
    die "checksum mismatch — the snapshot is corrupted, refusing to restore"

manifest_get() { sed -n "s/^$1=//p" "${SNAPSHOT}/manifest.env" | tail -1; }
PG_DATABASE=$(manifest_get PG_DATABASE)
PG_USER=$(manifest_get PG_USER)
PG_DUMP=$(manifest_get PG_DUMP)
PG_IMAGE=$(manifest_get PG_IMAGE)
PG_VOLUME=$(manifest_get PG_VOLUME)
VOLUMES=$(manifest_get VOLUMES)
[ -n "$PG_VOLUME" ] || PG_VOLUME=deployer_postgres_data
[ -n "$PG_DATABASE" ] && [ -n "$PG_USER" ] && [ -n "$PG_DUMP" ] ||
    die "manifest.env is incomplete (PG_DATABASE/PG_USER/PG_DUMP)"

cat <<EOF
Snapshot : ${SNAPSHOT}
Taken    : $(manifest_get CREATED_AT) on $(manifest_get HOSTNAME)
Database : ${PG_DATABASE} (user ${PG_USER}, image ${PG_IMAGE:-unknown})
Volumes  : ${VOLUMES:-none}
Secrets  : $(manifest_get SECRETS_VOLUME)
Roster   : $(manifest_get MESH_ROSTER_VOLUME)
EOF

if [ "$VERIFY_ONLY" -eq 1 ]; then
    log "Verified — nothing was changed"
    exit 0
fi

[ "$CONFIRM" -eq 1 ] || die "this replaces the node's state; re-run with --yes to proceed"
command -v docker >/dev/null 2>&1 || die "docker is required"
docker info >/dev/null 2>&1 || die "cannot talk to the docker daemon"

if [ "$STOP_STACK" -eq 1 ]; then
    [ -f "$COMPOSE_FILE" ] || die "compose file not found: ${COMPOSE_FILE}"
    log "Stopping the platform"
    docker compose -f "$COMPOSE_FILE" --profile all down ||
        die "could not stop the platform — stop it manually and retry"
fi

running=""
for name in setup-prod deployer-postgres svc-bff; do
    [ -z "$(docker ps -q --filter "name=${name}" | head -1)" ] || running="$name"
done
[ -z "$running" ] ||
    die "${running} is still running — stop the platform first (see --help)"

cleanup() { docker rm -f "$TEMP_CONTAINER" >/dev/null 2>&1 || true; }
trap cleanup EXIT

# ── Volumes ────────────────────────────────────────────────────────────────
for volume in $VOLUMES; do
    archive="${SNAPSHOT}/${volume}.tgz"
    [ -f "$archive" ] || die "archive missing for ${volume}: ${archive}"
    log "Restoring volume ${volume}"
    docker volume create "$volume" >/dev/null
    docker run --rm \
        -v "${volume}:/data" \
        -v "${SNAPSHOT}:/backup:ro" \
        "$HELPER_IMAGE" sh -c "rm -rf /data/* /data/.[!.]* 2>/dev/null; tar -C /data -xzf /backup/${volume}.tgz" ||
        die "could not restore volume ${volume}"
done

# ── Global database ────────────────────────────────────────────────────────
[ -f "${SNAPSHOT}/${PG_DUMP}" ] || die "dump missing: ${SNAPSHOT}/${PG_DUMP}"
[ -n "$PG_IMAGE" ] || PG_IMAGE=postgres:16-alpine

if docker volume inspect "$PG_VOLUME" >/dev/null 2>&1 &&
    [ -n "$(docker run --rm -v "${PG_VOLUME}:/data" "$HELPER_IMAGE" ls -A /data 2>/dev/null | head -1)" ]; then
    die "volume ${PG_VOLUME} already holds a database — restore onto a fresh node, or remove that volume deliberately"
fi

log "Restoring ${PG_DATABASE} from ${PG_DUMP}"
docker volume create "$PG_VOLUME" >/dev/null
docker run -d --name "$TEMP_CONTAINER" \
    -e POSTGRES_USER="$PG_USER" \
    -e POSTGRES_PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -d '\n')" \
    -e POSTGRES_DB="$PG_DATABASE" \
    -v "${PG_VOLUME}:/var/lib/postgresql/data" \
    "$PG_IMAGE" >/dev/null

ready=0
for _ in $(seq 1 90); do
    if docker exec "$TEMP_CONTAINER" pg_isready -U "$PG_USER" -d "$PG_DATABASE" >/dev/null 2>&1; then
        ready=1
        break
    fi
    sleep 1
done
[ "$ready" -eq 1 ] || die "the temporary Postgres did not become ready"

docker exec -i -u postgres "$TEMP_CONTAINER" \
    pg_restore -U "$PG_USER" -d "$PG_DATABASE" --clean --if-exists \
    <"${SNAPSHOT}/${PG_DUMP}" || die "pg_restore failed — the snapshot is intact; inspect the output above"

cleanup
log "Restore complete"
cat <<EOF

Next:
  scripts/install.sh            # converge the stack onto the restored state
  scripts/backup.sh             # take a fresh snapshot once it is healthy
Note: the node's platform secret lives in node_config (inside the SQLite
snapshot); without it sealed values do not open.
EOF
