#!/bin/bash
# =============================================================================
# Idle Monitor
# Called every minute by the entrypoint's background loop. Checks the last-activity timestamp and stops the
# container if it has been idle for longer than SCANNER_IDLE_TIMEOUT_SECONDS.
#
# This is the container-level safety net. If the app fails to stop the container
# after 10 minutes of inactivity, the container self-destructs after 2 hours.
# =============================================================================
set -euo pipefail

ACTIVITY_FILE="${SCANNER_ACTIVITY_FILE:-/var/run/scanner/last-activity}"
TIMEOUT="${SCANNER_IDLE_TIMEOUT_SECONDS:-7200}"
STOP_PID="${SCANNER_STOP_PID:-1}"

trap 'echo "[idle-monitor] error: line ${LINENO}: ${BASH_COMMAND}" >&2' ERR

if [ ! -f "$ACTIVITY_FILE" ]; then
    echo "[idle-monitor] No activity file found, creating one now"
    date +%s > "$ACTIVITY_FILE"
    exit 0
fi

LAST_ACTIVITY="$(cat "$ACTIVITY_FILE")"
NOW="$(date +%s)"
IDLE_SECONDS="$((NOW - LAST_ACTIVITY))"

if [ "$IDLE_SECONDS" -ge "$TIMEOUT" ]; then
    IDLE_MINUTES="$((IDLE_SECONDS / 60))"
    echo "[idle-monitor] self-stop reason=idle-timeout idle_seconds=${IDLE_SECONDS} timeout_seconds=${TIMEOUT} idle_minutes=${IDLE_MINUTES} target_pid=${STOP_PID}"

    # Kill PID 1 (the entrypoint). Docker will auto-remove the container.
    if ! kill -TERM "$STOP_PID"; then
        echo "[idle-monitor] error: failed to stop pid=${STOP_PID}" >&2
        exit 1
    fi
    exit 0
fi

# Log a heartbeat line every 30 minutes for debugging
if [ "$((IDLE_SECONDS % 1800))" -lt 60 ]; then
    IDLE_MINUTES="$((IDLE_SECONDS / 60))"
    echo "[idle-monitor] Container idle for ${IDLE_MINUTES}m (timeout: ${TIMEOUT}s) — staying alive"
fi
