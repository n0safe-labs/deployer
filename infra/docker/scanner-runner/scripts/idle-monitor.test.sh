#!/bin/bash
# Small self-check for idle-monitor.sh with a temp activity file and dummy target.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP_DIR="$(mktemp -d)"
TARGET_PID=""

cleanup() {
    if [ -n "$TARGET_PID" ] && kill -0 "$TARGET_PID" 2>/dev/null; then
        kill "$TARGET_PID" 2>/dev/null || true
    fi
    rm -rf "$TMP_DIR"
}
trap cleanup EXIT

ACTIVITY_FILE="$TMP_DIR/last-activity"
date +%s > "$ACTIVITY_FILE"
# Backdate activity so the monitor is past the 60s test timeout.
printf '%s\n' "$(( $(date +%s) - 120 ))" > "$ACTIVITY_FILE"

sleep 30 &
TARGET_PID=$!

SCANNER_ACTIVITY_FILE="$ACTIVITY_FILE" \
SCANNER_STOP_PID="$TARGET_PID" \
SCANNER_IDLE_TIMEOUT_SECONDS=60 \
    bash "$SCRIPT_DIR/idle-monitor.sh" > "$TMP_DIR/stdout" 2> "$TMP_DIR/stderr"

wait "$TARGET_PID" 2>/dev/null || true

if kill -0 "$TARGET_PID" 2>/dev/null; then
    echo "FAIL: idle-monitor did not kill configured target pid=$TARGET_PID" >&2
    exit 1
fi
TARGET_PID=""

grep -q 'self-stop reason=idle-timeout' "$TMP_DIR/stdout" || {
    echo "FAIL: missing self-stop reason on stdout" >&2
    cat "$TMP_DIR/stdout" >&2
    exit 1
}
grep -q 'idle_seconds=' "$TMP_DIR/stdout" || {
    echo "FAIL: missing idle_seconds on stdout" >&2
    cat "$TMP_DIR/stdout" >&2
    exit 1
}
grep -q 'timeout_seconds=60' "$TMP_DIR/stdout" || {
    echo "FAIL: missing timeout_seconds on stdout" >&2
    cat "$TMP_DIR/stdout" >&2
    exit 1
}

echo "PASS: idle-monitor self-stop logged and target killed"
