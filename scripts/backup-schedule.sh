#!/usr/bin/env bash
# =====================================================================
# Schedule the platform snapshot (OPS-013 scheduler slice).
#
# `scripts/backup.sh` is manual on purpose in phase 1. This script puts it on a
# host systemd timer so the RPO stops depending on the operator remembering:
#
#   scripts/backup-schedule.sh print            # review the units
#   sudo scripts/backup-schedule.sh install     # write + enable the timer
#   sudo scripts/backup-schedule.sh install --keep 7
#   sudo scripts/backup-schedule.sh remove
#   scripts/backup-schedule.sh status
#   scripts/backup-schedule.sh run              # a scheduled run, right now
#
# WHY SYSTEMD AND NOT A CONTAINER CRON
# The snapshot reads the host's Docker engine and volumes; a compose sidecar
# would need the socket, the host paths and a second copy of backup.sh, and it
# would die with the platform it is supposed to outlive.
#
# DESTINATION (design slice, not implemented here)
# `--out` is a local directory. Point it at a mounted off-node filesystem
# (NFS/SMB) to get the archive off the machine today; S3/SFTP, encryption and
# remote retention are OPS-015. `--keep` prunes LOCAL snapshots only, which is
# scheduler hygiene, not a backup policy.
#
# `install`/`remove` need root (they write /etc/systemd/system). `print`,
# `status` and `run` do not.
# =====================================================================
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
PRODUCT_DIR=$(cd -- "${SCRIPT_DIR}/.." && pwd)

COMMAND=${1:-help}
if [ "$#" -gt 0 ]; then shift; fi

PROJECT_NAME=${COMPOSE_PROJECT_NAME:-nextjs-nestjs}
OUT_DIR="${BACKUP_DIR:-${PRODUCT_DIR}/backups}"
CALENDAR="*-*-* 03:30:00"
KEEP=0
UNIT="deployer-backup"
DRY_RUN=0

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() {
    printf '\033[1;31merror\033[0m %s\n' "$*" >&2
    exit 1
}

usage() {
    cat <<'EOF'
Usage: scripts/backup-schedule.sh <command> [options]

Commands:
  print      print the systemd service + timer (no changes)
  install    write the units to /etc/systemd/system and enable the timer (root)
  remove     disable and delete the units (root)
  status     show whether the timer is installed and active
  run        take a scheduled snapshot now
  help       this text

Options:
  --project NAME    compose project (default: COMPOSE_PROJECT_NAME, else nextjs-nestjs)
  --out DIR         snapshot directory (default: <product>/backups; mount an
                    off-node filesystem here)
  --calendar SPEC   OnCalendar value (default: "*-*-* 03:30:00")
  --keep N          keep the newest N local snapshots (default: 0 = keep all)
  --unit NAME       systemd unit base name (default: deployer-backup)
  --dry-run         print what install/remove/run would do
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --project) PROJECT_NAME=${2:?"--project needs a value"}; shift 2 ;;
        --project=*) PROJECT_NAME=${1#*=}; shift ;;
        --out) OUT_DIR=${2:?"--out needs a value"}; shift 2 ;;
        --out=*) OUT_DIR=${1#*=}; shift ;;
        --calendar) CALENDAR=${2:?"--calendar needs a value"}; shift 2 ;;
        --calendar=*) CALENDAR=${1#*=}; shift ;;
        --keep) KEEP=${2:?"--keep needs a value"}; shift 2 ;;
        --keep=*) KEEP=${1#*=}; shift ;;
        --unit) UNIT=${2:?"--unit needs a value"}; shift 2 ;;
        --unit=*) UNIT=${1#*=}; shift ;;
        --dry-run) DRY_RUN=1; shift ;;
        -h | --help | help) usage; exit 0 ;;
        *) die "unknown argument: $1 (try --help)" ;;
    esac
done

case "$KEEP" in
    *[!0-9]*) die "--keep expects a non-negative number, got: ${KEEP}" ;;
esac
case "$OUT_DIR" in
    /*) ;;
    *) OUT_DIR="${PRODUCT_DIR}/${OUT_DIR#./}" ;;
esac

UNIT_DIR=/etc/systemd/system
SERVICE="${UNIT_DIR}/${UNIT}.service"
TIMER="${UNIT_DIR}/${UNIT}.timer"

service_unit() {
    cat <<EOF
[Unit]
Description=Deployer platform snapshot (OPS-013)
Documentation=file://${PRODUCT_DIR}/docs/runbooks/backup-restore.md
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
User=root
ExecStart=${SCRIPT_DIR}/backup.sh --project ${PROJECT_NAME} --out ${OUT_DIR} --label scheduled
EOF
    if [ "$KEEP" -gt 0 ]; then
        # Local retention only: newest N snapshot directories, prefix-matched to
        # the timestamp format backup.sh writes.
        cat <<EOF
ExecStart=/bin/sh -c 'ls -1dt ${OUT_DIR}/2* | tail -n +$((KEEP + 1)) | xargs -r rm -rf'
EOF
    fi
}

timer_unit() {
    cat <<EOF
[Unit]
Description=Daily Deployer platform snapshot

[Timer]
OnCalendar=${CALENDAR}
Persistent=true
RandomizedDelaySec=600

[Install]
WantedBy=timers.target
EOF
}

print_units() {
    printf '# %s\n' "$SERVICE"
    service_unit
    printf '\n# %s\n' "$TIMER"
    timer_unit
}

require_root() {
    [ "$(id -u)" -eq 0 ] || die "$1 needs root (sudo scripts/backup-schedule.sh $1)"
}

case "$COMMAND" in
    print)
        print_units
        ;;
    install)
        if [ "$DRY_RUN" -eq 1 ]; then
            log "Would write ${SERVICE} and ${TIMER}, then enable ${UNIT}.timer"
            print_units
            exit 0
        fi
        require_root install
        install -d -m 0755 "$UNIT_DIR"
        service_unit >"$SERVICE"
        timer_unit >"$TIMER"
        chmod 0644 "$SERVICE" "$TIMER"
        systemctl daemon-reload
        systemctl enable --now "${UNIT}.timer"
        log "Installed ${UNIT}.timer — snapshots go to ${OUT_DIR}"
        ;;
    remove)
        if [ "$DRY_RUN" -eq 1 ]; then
            log "Would disable ${UNIT}.timer and remove ${SERVICE} + ${TIMER}"
            exit 0
        fi
        require_root remove
        systemctl disable --now "${UNIT}.timer" 2>/dev/null || true
        rm -f "$SERVICE" "$TIMER"
        systemctl daemon-reload
        log "Removed ${UNIT}.service and ${UNIT}.timer"
        ;;
    status)
        if [ ! -f "$TIMER" ]; then
            log "Not installed (${TIMER} is absent)"
            exit 0
        fi
        systemctl status --no-pager "${UNIT}.timer" || true
        ;;
    run)
        if [ "$DRY_RUN" -eq 1 ]; then
            log "Would run ${SCRIPT_DIR}/backup.sh --project ${PROJECT_NAME} --out ${OUT_DIR} --label scheduled"
            exit 0
        fi
        "${SCRIPT_DIR}/backup.sh" --project "$PROJECT_NAME" --out "$OUT_DIR" --label scheduled
        ;;
    help | -h | --help)
        usage
        ;;
    *) die "unknown command: ${COMMAND} (try --help)" ;;
esac
