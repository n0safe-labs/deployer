#!/bin/sh
# Wire the delivery automations from docs/delivery/automations/*.md.
#
# Each file is the single source of truth for one automation:
#   line 1: "# <automation name>"
#   line 2: "Trigger: <source>.<event> [k=v ...] [<source>.<event> ...]"
#           or "Trigger: <preset> [HH:MM]"
#   blank line, then the prompt body verbatim.
#
# Creates the automation when its name is unknown, edits it when it exists.
# Idempotent. Requires: orca (signed in), python3, and the bot named by -b.
#
# Usage: scripts/delivery/wire-automations.sh [-n] [-b <bot>]
set -eu

usage() { echo "usage: $0 [-n] [-b bot-name]" >&2; }

bot='Deployer Warden'
dry=''
while [ $# -gt 0 ]; do
    case $1 in
        -n) dry=1; shift ;;
        -b) [ $# -ge 2 ] || { usage; exit 2; }; bot=$2; shift 2 ;;
        *) usage; exit 2 ;;
    esac
done

root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
dir="$root/docs/delivery/automations"
[ -d "$dir" ] || { echo "missing $dir" >&2; exit 1; }

existing=$(orca automations list --json | python3 -c '
import json, sys
for a in json.load(sys.stdin)["result"]["automations"]:
    print(a["id"], a["name"], sep="\t")
')

tmp=$(mktemp -d "${TMPDIR:-/tmp}/orca-wire.XXXXXX")
trap 'rm -rf "$tmp"' EXIT INT TERM

for file in "$dir"/*.md; do
    [ -f "$file" ] || continue
    name=$(sed -n '1s/^# //p' "$file")
    trigger=$(sed -n '2s/^Trigger: //p' "$file")
    if [ -z "$name" ] || [ -z "$trigger" ]; then
        echo "skip $file: needs '# name' on line 1 and 'Trigger:' on line 2" >&2
        continue
    fi

    awk 'body { print } !body && /^$/ { body = 1 }' "$file" >"$tmp/prompt"
    if [ ! -s "$tmp/prompt" ]; then
        echo "skip $file: empty prompt body" >&2
        continue
    fi

    # Trigger tokens: a source.event opens a spec, key=value tokens extend it.
    printf '%s\n' "$trigger" |
        awk '{ for (i = 1; i <= NF; i++) {
                   if ($i ~ /^[a-z]+\.[a-z_]+$/) { if (n) print buf; buf = $i; n = 1 }
                   else if (n) buf = buf " " $i
               } }
               END { if (n) print buf }' >"$tmp/specs"

    id=$(printf '%s\n' "$existing" | awk -F'\t' -v n="$name" '$2 == n { print $1; exit }')
    verb=$([ -n "$id" ] && echo edit || echo create)

    if [ -n "$dry" ]; then
        echo "$verb  $name  ($trigger)"
        continue
    fi

    set --
    while IFS= read -r spec; do
        [ -n "$spec" ] && set -- "$@" --on "$spec"
    done <"$tmp/specs"

    # No event specs means a schedule. Only "<preset> [HH:MM]" is supported.
    if [ ! -s "$tmp/specs" ]; then
        preset=${trigger%% *}
        rest=$(printf '%s' "${trigger#"$preset"}" | sed 's/^ *//')
        case $rest in
            *' '*) echo "skip $file: schedule '$trigger' has more than '<preset> [HH:MM]'" >&2; continue ;;
        esac
        set -- "$@" --trigger "$preset"
        [ -n "$rest" ] && set -- "$@" --time "$rest"
    fi

    if [ "$verb" = edit ]; then
        orca automations edit "$id" --name "$name" --prompt "$(cat "$tmp/prompt")" "$@" --json >/dev/null
        echo "edited $name"
    else
        orca automations create --bot "$bot" --name "$name" \
            --prompt "$(cat "$tmp/prompt")" "$@" --json >/dev/null
        echo "created $name"
    fi
done
