#!/bin/bash
# =============================================================================
# Scanner Runner Entrypoint
#
# Records the initial activity timestamp, starts the idle-monitor loop writing
# directly to the container's stdout/stderr (visible in `docker logs`), and
# keeps the container alive until the idle monitor stops PID 1 or Docker sends
# SIGTERM/SIGINT.
#
# The container uses Docker AutoRemove. When the idle-monitor determines the
# container has been inactive too long, it kills PID 1 (this script), causing
# Docker to automatically remove the container.
# =============================================================================
set -uo pipefail

TIMEOUT="${SCANNER_IDLE_TIMEOUT_SECONDS:-7200}"
MONITOR_PID=""
KEEPALIVE_PID=""

cleanup() {
    trap - TERM INT
    if [ -n "$MONITOR_PID" ]; then
        kill "$MONITOR_PID" 2>/dev/null || true
    fi
    if [ -n "$KEEPALIVE_PID" ]; then
        kill "$KEEPALIVE_PID" 2>/dev/null || true
    fi
    exit 0
}
trap cleanup TERM INT

# Record initial activity timestamp
date +%s > /var/run/scanner/last-activity

echo "[scanner-entrypoint] idle-monitor started timeout_seconds=${TIMEOUT}"

# Check idle state every minute without a cron daemon (busybox/Alpine image).
# The loop inherits stdout/stderr so `docker logs` shows heartbeats and self-stop.
(
    while sleep 60; do
        if ! /usr/local/bin/idle-monitor; then
            echo "[scanner-entrypoint] idle-monitor failed; continuing" >&2
        fi
    done
) &
MONITOR_PID=$!

# Keep the container alive; wait is interruptible so TERM/INT runs cleanup.
tail -f /dev/null &
KEEPALIVE_PID=$!
wait "$KEEPALIVE_PID" || true
