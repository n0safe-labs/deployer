#!/usr/bin/env bash
# =====================================================================
# Platform restore — phase 1 of OPS-013.
#
# Restores a snapshot written by scripts/backup.sh onto a node whose platform
# is STOPPED. Intended for a fresh single node (disaster recovery), which is
# the only shape phase 1 promises.
#
# DESTRUCTIVE BY DESIGN: every volume in the snapshot is emptied and replaced,
# the cluster roles are restored from the roles dump, and every recorded
# database is recreated from its logical dump. Supports multi-database
# snapshots and legacy single-database manifests. `--yes` is required;
# `--verify-only` checks integrity without touching anything.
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

  --yes          required for a real restore (replaces volumes, roles and every recorded database)
  --verify-only  validate SHA256SUMS and the manifest, change nothing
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
PG_DATABASES=$(manifest_get PG_DATABASES)
PG_USER=$(manifest_get PG_USER)
PG_DUMP=$(manifest_get PG_DUMP)
PG_ROLES_DUMP=$(manifest_get PG_ROLES_DUMP)
PG_IMAGE=$(manifest_get PG_IMAGE)
PG_VOLUME=$(manifest_get PG_VOLUME)
VOLUMES=$(manifest_get VOLUMES)
[ -n "$PG_VOLUME" ] || PG_VOLUME=deployer_postgres_data
[ -n "$PG_DATABASE" ] && [ -n "$PG_USER" ] && [ -n "$PG_DUMP" ] ||
    die "manifest.env is incomplete (PG_DATABASE/PG_USER/PG_DUMP)"
# Legacy snapshots only recorded the single global database; new snapshots
# always carry PG_DATABASES (possibly empty only for an explicit partial).
if ! grep -q '^PG_DATABASES=' "${SNAPSHOT}/manifest.env"; then
    PG_DATABASES="$PG_DATABASE"
fi

dump_file_for() {
    if [ "$1" = "$PG_DATABASE" ]; then
        printf '%s' "$PG_DUMP"
    else
        printf 'postgres-%s.dump' "$1"
    fi
}

for db in $PG_DATABASES; do
    dump=$(dump_file_for "$db")
    [ -f "${SNAPSHOT}/${dump}" ] ||
        die "dump missing for database ${db}: ${SNAPSHOT}/${dump}"
done
if [ -n "$PG_ROLES_DUMP" ]; then
    [ -f "${SNAPSHOT}/${PG_ROLES_DUMP}" ] ||
        die "roles dump missing: ${SNAPSHOT}/${PG_ROLES_DUMP}"
fi

cat <<EOF
Snapshot : ${SNAPSHOT}
Taken    : $(manifest_get CREATED_AT) on $(manifest_get HOSTNAME)
Database : ${PG_DATABASE} (user ${PG_USER}, image ${PG_IMAGE:-unknown})
Databases: ${PG_DATABASES:-none}
Roles    : ${PG_ROLES_DUMP:-none}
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

# ── Roles + databases ──────────────────────────────────────────────────────
[ -n "$PG_IMAGE" ] || PG_IMAGE=postgres:16-alpine

if docker volume inspect "$PG_VOLUME" >/dev/null 2>&1 &&
    [ -n "$(docker run --rm -v "${PG_VOLUME}:/data" "$HELPER_IMAGE" ls -A /data 2>/dev/null | head -1)" ]; then
    die "volume ${PG_VOLUME} already holds a database — restore onto a fresh node, or remove that volume deliberately"
fi

sql_ident() {
    local escaped
    escaped=$(printf '%s' "$1" | sed 's/"/""/g')
    printf '"%s"' "$escaped"
}

db_owner() {
    case "$1" in
        identity_db) printf '%s' identity ;;
        project_db) printf '%s' project ;;
        runtime_db) printf '%s' runtime ;;
        fleet_db) printf '%s' fleet ;;
        health_db) printf '%s' health ;;
        platform_db) printf '%s' platform ;;
        *) printf '%s' "$PG_USER" ;;
    esac
}

docker volume create "$PG_VOLUME" >/dev/null
docker run -d --name "$TEMP_CONTAINER" \
    -e POSTGRES_USER="$PG_USER" \
    -e POSTGRES_PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -d '\n')" \
    -e POSTGRES_DB=postgres \
    -v "${PG_VOLUME}:/var/lib/postgresql/data" \
    "$PG_IMAGE" >/dev/null

ready=0
for _ in $(seq 1 90); do
    if docker exec "$TEMP_CONTAINER" pg_isready -U "$PG_USER" -d postgres >/dev/null 2>&1; then
        ready=1
        break
    fi
    sleep 1
done
[ "$ready" -eq 1 ] || die "the temporary Postgres did not become ready"

if [ -n "$PG_ROLES_DUMP" ]; then
    log "Restoring roles from ${PG_ROLES_DUMP}"
    # The temporary cluster already has the bootstrap superuser. Drop only its
    # CREATE ROLE statement from pg_dumpall's stream so ALTER ROLE/GRANTs apply
    # and every other role is created normally.
    if ! ROLE="$PG_USER" awk '
        BEGIN {
            role = ENVIRON["ROLE"]
            qrole = "\"" role "\""
            gsub(/"/, "\"\"", qrole)
        }
        $0 == "CREATE ROLE " role ";" || $0 == "CREATE ROLE " qrole ";" ||
        index($0, "CREATE ROLE " role " WITH ") == 1 ||
        index($0, "CREATE ROLE " qrole " WITH ") == 1 { next }
        { print }
    ' <"${SNAPSHOT}/${PG_ROLES_DUMP}" |
        docker exec -i -u postgres "$TEMP_CONTAINER" \
            psql -X -v ON_ERROR_STOP=1 -U "$PG_USER" -d postgres >/dev/null; then
        die "role restore failed — the snapshot is intact; inspect the output above"
    fi
else
    log "WARNING: snapshot has no roles dump; roles/password hashes are not restored"
fi

case " $PG_DATABASES " in
    *" $PG_DATABASE "*) ;;
    *) log "WARNING: global database ${PG_DATABASE} is absent from this partial snapshot" ;;
esac

for db in $PG_DATABASES; do
    dump=$(dump_file_for "$db")
    archive="${SNAPSHOT}/${dump}"
    [ -f "$archive" ] || die "dump missing for database ${db}: ${archive}"
    owner=$(db_owner "$db")
    log "Restoring ${db} from ${dump}"
    docker exec -u postgres "$TEMP_CONTAINER" \
        psql -X -v ON_ERROR_STOP=1 -U "$PG_USER" -d postgres \
        -c "CREATE DATABASE $(sql_ident "$db") OWNER $(sql_ident "$owner")" ||
        die "could not create database ${db} — the snapshot is intact; inspect the output above"
    docker exec -i -u postgres "$TEMP_CONTAINER" \
        pg_restore -U "$PG_USER" -d "$db" --clean --if-exists \
        <"$archive" ||
        die "pg_restore failed for database ${db} — the snapshot is intact; inspect the output above"
done

cleanup
log "Restore complete"
cat <<EOF

Next:
  scripts/install.sh            # converge the stack onto the restored state
  scripts/backup.sh             # take a fresh snapshot once it is healthy
Note: the node's platform secret lives in node_config (inside the SQLite
snapshot); without it sealed values do not open.
EOF
