#!/bin/sh
# The public edge's connector, as a compose-owned service that waits for the app to ask for it.
#
# The platform decides WHETHER and WHAT to run (the Network page's public lane, the tunnel's credential); this
# process only does it. The supervisor publishes one file, `edge-connector.spec` (format: see
# packages/platform-supervisors/src/edge-connector/handoff.ts), and this loop makes cloudflared match it:
#
#   file present   -> cloudflared runs with the file's arguments and environment (restarted when the file changes)
#   file absent    -> cloudflared is stopped, and this container idles
#
# This container IS the connector: compose owns it (`compose ps`, `logs`, `restart`, `down` all see it) and no
# second container is started. One per stack: the stack has one edge provider and one tunnel.
#
# Only `cloudflared` is ever executed, whatever the file names: the file is data from a shared volume, so it
# cannot choose a program. The file's image is not used (this image is built from cloudflared's own, see the
# compose service). The credential reaches only the child's environment, never argv, and nothing here prints it.
set -u

SPEC="${SPEC:-/spec/edge-connector.spec}"
INTERVAL="${CONNECTOR_INTERVAL:-5}"
WAIT_LOG_INTERVAL="${WAIT_LOG_INTERVAL:-60}"
BIN="${CLOUDFLARED_BIN:-cloudflared}"
STATE_FILE="${CONNECTOR_STATE_FILE:-/tmp/edge-connector.state}"

child=""
applied=""
last_sum=""
last_kind=""
sleeper=""

log() {
    log_level=$1
    shift
    printf '%s [edge-connector] %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$log_level" "$*"
}

alive() { [ -n "$child" ] && kill -0 "$child" 2>/dev/null; }

write_state() {
    write_kind=$1
    write_pid=${2:-}
    write_tmp="${STATE_FILE}.tmp.$$"
    mkdir -p "$(dirname "$STATE_FILE")" 2>/dev/null || true
    if printf 'kind=%s\npid=%s\n' "$write_kind" "$write_pid" >"$write_tmp" 2>/dev/null; then
        mv -f "$write_tmp" "$STATE_FILE" 2>/dev/null || rm -f "$write_tmp" 2>/dev/null
    fi
}

healthcheck() {
    if [ ! -r "$STATE_FILE" ]; then
        printf '[edge-connector] healthcheck failed: connector state not ready path=%s\n' "$STATE_FILE" >&2
        return 1
    fi
    check_kind=$(sed -n 's/^kind=//p' "$STATE_FILE" | head -n 1)
    check_pid=$(sed -n 's/^pid=//p' "$STATE_FILE" | head -n 1)
    case "$check_kind" in
        absent)
            printf 'edge-connector healthy: no connector requested (spec absent) path=%s\n' "$SPEC"
            return 0
            ;;
        running)
            if [ -n "$check_pid" ] && kill -0 "$check_pid" 2>/dev/null; then
                printf 'edge-connector healthy: cloudflared pid=%s\n' "$check_pid"
                return 0
            fi
            printf 'edge-connector unhealthy: cloudflared pid=%s not running path=%s\n' "${check_pid:-none}" "$SPEC" >&2
            return 1
            ;;
        empty)
            printf 'edge-connector unhealthy: spec present but empty path=%s\n' "$SPEC" >&2
            return 1
            ;;
        refused)
            printf 'edge-connector unhealthy: spec refused (invalid entrypoint) path=%s\n' "$SPEC" >&2
            return 1
            ;;
        *)
            printf 'edge-connector unhealthy: state=%s path=%s\n' "${check_kind:-unset}" "$SPEC" >&2
            return 1
            ;;
    esac
}

reap_child() {
    reap_pid=$child
    reap_status=0
    wait "$child" 2>/dev/null || reap_status=$?
    child=""
    applied=""
    write_state exited "$reap_pid"
    if [ "$reap_status" -gt 128 ]; then
        reap_sig=$((reap_status - 128))
        log ERROR "cloudflared exited code=${reap_status} signal=${reap_sig} pid=${reap_pid}"
    elif [ "$reap_status" -eq 0 ]; then
        log WARN "cloudflared exited code=0 signal=none pid=${reap_pid}"
    else
        log ERROR "cloudflared exited code=${reap_status} signal=none pid=${reap_pid}"
    fi
}

stop_child() {
    stop_reason=$1
    [ -n "$child" ] || return 0
    if alive; then
        stop_pid=$child
        log INFO "stopping cloudflared pid=${stop_pid} reason=${stop_reason}"
        kill "$stop_pid" 2>/dev/null
        stop_status=0
        wait "$stop_pid" 2>/dev/null || stop_status=$?
        child=""
        applied=""
        if [ "$stop_status" -gt 128 ]; then
            stop_sig=$((stop_status - 128))
            log INFO "cloudflared stopped code=${stop_status} signal=${stop_sig} pid=${stop_pid} reason=${stop_reason}"
        else
            log INFO "cloudflared stopped code=${stop_status} signal=none pid=${stop_pid} reason=${stop_reason}"
        fi
    else
        reap_child
    fi
}

start() {
    start_reason=$1
    entrypoint=""
    envs=""
    argc=0
    envc=0
    set --
    while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in
            entrypoint:*) entrypoint="${line#entrypoint:}" ;;
            arg:*) set -- "$@" "${line#arg:}"; argc=$((argc + 1)) ;;
            env:*)
                envs="${envs}${line#env:}
"
                envc=$((envc + 1))
                ;;
        esac
    done <"$SPEC"

    case "${entrypoint##*/}" in
        cloudflared | "") ;;
        *)
            log WARN "spec parse: refused entrypoint (only cloudflared is allowed)"
            write_state refused ""
            return 1
            ;;
    esac

    log INFO "spec parse: accepted args=${argc} env=${envc}"
    (
        # Only the child sees the credential. Splitting on newlines with globbing off means a value is never
        # expanded or evaluated, and a key that is not a plain name is skipped. No file holds it on the way.
        set -f
        IFS='
'
        for kv in $envs; do
            case "${kv%%=*}" in
                "" | *[!A-Za-z0-9_]*) ;;
                *) export "$kv" ;;
            esac
        done
        unset IFS
        exec "$BIN" "$@"
    ) &
    child=$!
    log INFO "starting cloudflared pid=${child} args=${argc} reason=${start_reason}"
    write_state running "$child"
}

shutdown() {
    shutdown_sig=$1
    trap '' TERM INT
    log INFO "received ${shutdown_sig}; stopping connector"
    if [ -n "$sleeper" ]; then
        kill "$sleeper" 2>/dev/null
        wait "$sleeper" 2>/dev/null
        sleeper=""
    fi
    stop_child "signal-${shutdown_sig}"
    log INFO "edge-connector exiting reason=signal-${shutdown_sig}"
    exit 0
}

trap 'shutdown TERM' TERM
trap 'shutdown INT' INT

if [ "${1:-}" = "--healthcheck" ]; then
    healthcheck
    exit $?
fi

log INFO "init spec=${SPEC} bin=${BIN} interval=${INTERVAL} wait_log_interval=${WAIT_LOG_INTERVAL}"
write_state starting ""

while true; do
    if [ -n "$child" ] && ! alive; then
        reap_child
    fi

    if [ -e "$SPEC" ]; then
        if [ ! -s "$SPEC" ]; then
            if [ "$last_kind" != "empty" ]; then
                if [ -n "$child" ]; then
                    stop_child "spec-empty"
                fi
                log WARN "spec present but empty: refused path=${SPEC}"
                last_kind="empty"
                last_sum=""
                applied=""
                write_state empty ""
            fi
        else
            sum="$(cksum <"$SPEC")"
            if [ "$last_kind" = "refused" ] && [ "$sum" = "$last_sum" ]; then
                if [ -n "$child" ]; then
                    stop_child "spec-refused"
                fi
            elif [ -n "$child" ] && [ "$sum" = "$applied" ]; then
                :
            else
                if [ "$sum" != "$last_sum" ] || { [ "$last_kind" != "valid" ] && [ "$last_kind" != "refused" ]; }; then
                    log INFO "spec present path=${SPEC}"
                fi
                had_child=0
                if [ -n "$child" ]; then
                    stop_child "spec-changed"
                    had_child=1
                fi
                if [ "$sum" = "$last_sum" ] && [ "$last_kind" = "valid" ]; then
                    start_reason="restart-after-exit"
                elif [ "$had_child" = "1" ]; then
                    start_reason="spec-changed"
                else
                    start_reason="spec-present"
                fi
                if start "$start_reason"; then
                    applied="$sum"
                    last_sum="$sum"
                    last_kind="valid"
                else
                    applied=""
                    last_sum="$sum"
                    last_kind="refused"
                    write_state refused ""
                fi
            fi
        fi
    else
        if [ "$last_kind" != "absent" ]; then
            if [ -n "$child" ]; then
                stop_child "spec-absent"
            fi
            if [ "$last_kind" = "valid" ] || [ "$last_kind" = "refused" ] || [ "$last_kind" = "empty" ]; then
                log INFO "no connector wanted (spec absent); waiting for spec path=${SPEC}"
            else
                log INFO "waiting for spec path=${SPEC} (spec absent)"
            fi
            last_kind="absent"
            last_sum=""
            applied=""
            write_state absent ""
            wait_since=$(date +%s)
            wait_last_log=$wait_since
            wait_attempts=0
        else
            wait_attempts=$((wait_attempts + 1))
            now_s=$(date +%s)
            if [ $((now_s - wait_last_log)) -ge "$WAIT_LOG_INTERVAL" ]; then
                log INFO "still waiting for spec path=${SPEC} elapsed=$((now_s - wait_since))s attempts=${wait_attempts}"
                wait_last_log=$now_s
            fi
        fi
    fi

    sleep "$INTERVAL" &
    sleeper=$!
    wait "$sleeper" 2>/dev/null
    sleeper=""
done
