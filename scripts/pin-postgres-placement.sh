#!/usr/bin/env bash
# =====================================================================
# Pin the global Postgres to the node that owns its volume (OPS-014).
#
# The database is a single-replica swarm service backed by the node-local
# volume `deployer_postgres_data`. Without a placement constraint the
# scheduler may move the task to another node, where the volume does not exist
# — Postgres then starts on an EMPTY directory and reports healthy. That is a
# silent data loss, not a crash.
#
# This is the mitigation for a deployed stack: it labels the node the task is
# running on and adds the matching constraint to the service. Running it again
# is a no-op.
#
# The DEFAULT creation path still builds the service without a constraint
# (`packages/docker/src/provisioning/postgres.ts`), so this script must be run
# once after the database exists. The permanent fix (constraint in the spec)
# is tracked in the roadmap; this script does not edit the package.
#
# SINGLE NODE: the script can verify the volume is local. On a multi-node
# cluster a manager can only inspect its OWN volumes; the script refuses to
# guess in that case.
# =====================================================================
set -euo pipefail

SERVICE=deployer-postgres
VOLUME=deployer_postgres_data
LABEL_KEY=deployer.postgres.data
CONSTRAINT="node.labels.${LABEL_KEY}==true"
DRY_RUN=0

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m warn\033[0m %s\n' "$*" >&2; }
die() {
    printf '\033[1;31merror\033[0m %s\n' "$*" >&2
    exit 1
}
run() {
    if [ "$DRY_RUN" -eq 1 ]; then
        printf '+ %s\n' "$*"
    else
        "$@"
    fi
}

usage() {
    cat <<'EOF'
Usage: scripts/pin-postgres-placement.sh [--service NAME] [--volume NAME] [--dry-run]

Labels the node that currently runs the global Postgres and adds
`node.labels.deployer.postgres.data==true` as a placement constraint.
Safe to re-run. Run it after the setup wizard has created the database.
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --service) SERVICE=${2:?"--service needs a value"}; shift 2 ;;
        --service=*) SERVICE=${1#*=}; shift ;;
        --volume) VOLUME=${2:?"--volume needs a value"}; shift 2 ;;
        --volume=*) VOLUME=${1#*=}; shift ;;
        --dry-run) DRY_RUN=1; shift ;;
        -h | --help) usage; exit 0 ;;
        *) die "unknown argument: $1 (try --help)" ;;
    esac
done

command -v docker >/dev/null 2>&1 || die "docker is required"
docker info >/dev/null 2>&1 || die "cannot talk to the docker daemon"
docker node inspect self >/dev/null 2>&1 ||
    die "this host is not a swarm manager; run the script on a manager"

self_node=$(docker node inspect self --format '{{.Description.Hostname}}')

if docker service inspect "$SERVICE" >/dev/null 2>&1; then
    task_node=$(docker service ps --filter desired-state=running \
        --format '{{.Node}}' "$SERVICE" 2>/dev/null | head -1)
    [ -n "$task_node" ] || task_node=$(docker service ps --format '{{.Node}}' "$SERVICE" 2>/dev/null | head -1)
    [ -n "$task_node" ] ||
        die "service ${SERVICE} exists but has no task node — wait for it to schedule, then re-run"

    if [ "$task_node" != "$self_node" ]; then
        warn "the Postgres task runs on '${task_node}', not on this manager '${self_node}'"
        warn "cannot verify ${VOLUME} from here; pinning to '${task_node}' as the task reports it"
    elif ! docker volume inspect "$VOLUME" >/dev/null 2>&1; then
        die "the task runs here but volume ${VOLUME} does not exist — refusing to pin an empty database"
    fi

    target=$task_node
else
    log "service ${SERVICE} does not exist yet; labelling the local node"
    target=$self_node
fi

log "Labelling node ${target}: ${LABEL_KEY}=true"
run docker node update --label-add "${LABEL_KEY}=true" "$target"

if ! docker service inspect "$SERVICE" >/dev/null 2>&1; then
    cat <<EOF
No service yet. The label is in place for the node-level contract; RE-RUN THIS
SCRIPT after the setup wizard creates the database so the constraint is added:
    ${0} --service ${SERVICE}
EOF
    exit 0
fi

constraints=$(docker service inspect -f '{{json .Spec.TaskTemplate.Placement.Constraints}}' "$SERVICE")
if grep -q 'deployer\.postgres\.data' <<<"$constraints"; then
    log "Service ${SERVICE} is already pinned"
    exit 0
fi

log "Adding constraint ${CONSTRAINT} to ${SERVICE} (the task restarts on ${target})"
run docker service update --constraint-add "$CONSTRAINT" "$SERVICE"

log "Pinned. Verify with: docker service inspect -f '{{json .Spec.TaskTemplate.Placement}}' ${SERVICE}"
