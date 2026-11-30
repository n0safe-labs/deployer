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
BIN="${CLOUDFLARED_BIN:-cloudflared}"

child=""
applied=""

log() { printf '[edge-connector] %s\n' "$*"; }

alive() { [ -n "$child" ] && kill -0 "$child" 2>/dev/null; }

stop() {
    if alive; then
        kill "$child" 2>/dev/null
        wait "$child" 2>/dev/null
        log "cloudflared stopped"
    fi
    child=""
}

start() {
    entrypoint=""
    envs=""
    set --
    while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in
            entrypoint:*) entrypoint="${line#entrypoint:}" ;;
            arg:*) set -- "$@" "${line#arg:}" ;;
            env:*) envs="${envs}${line#env:}
" ;;
        esac
    done <"$SPEC"

    case "${entrypoint##*/}" in
        cloudflared | "") ;;
        *)
            log "the spec names a program other than cloudflared: refused"
            return 1
            ;;
    esac

    log "starting cloudflared"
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
}

trap 'stop; exit 0' TERM INT

log "waiting for ${SPEC}"
while true; do
    if [ -s "$SPEC" ]; then
        sum="$(cksum <"$SPEC")"
        if [ "$sum" != "$applied" ] || ! alive; then
            if alive; then stop; fi
            if start; then
                applied="$sum"
            else
                applied=""
            fi
        fi
    elif [ -n "$applied" ] || alive; then
        log "no connector wanted"
        stop
        applied=""
    fi
    sleep "$INTERVAL" &
    wait $!
done
