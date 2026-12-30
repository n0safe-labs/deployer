#!/bin/sh
# Re-run the Verification commands of `verified` tickets not updated in 30+ days.
#
# Each candidate whose commands all pass gets one `re-verified <date>` comment
# and keeps its label. A failing command applies `needs-you` and posts one
# comment naming the command and its first error line. A ticket with no
# Verification commands is reported `skipped: no commands` and left alone.
#
# Usage: scripts/delivery/reverify-tickets.sh [--dry-run] [--limit <k>] [-R owner/repo] [--help]
#   --dry-run       list candidates as `#<n> <title> (<age>d)` and start nothing.
#   --limit <k>     cap the tickets checked in one run (default 5).
#   -R owner/repo   GitHub repository (default n0safe-labs/deployer).
#   --help          print this usage.
set -eu

usage() { sed -n '2,13s/^# \{0,1\}//p' "$0"; }

dry=''
limit=5
repo='n0safe-labs/deployer'
while [ $# -gt 0 ]; do
    case $1 in
        --dry-run) dry=1; shift ;;
        --limit)
            [ $# -ge 2 ] || {
                echo "reverify: --limit needs a value (e.g. --limit 5). Run: sh scripts/delivery/reverify-tickets.sh --help" >&2
                exit 2
            }
            limit=$2
            shift 2
            ;;
        -R)
            [ $# -ge 2 ] || {
                echo "reverify: -R needs owner/repo. Run: sh scripts/delivery/reverify-tickets.sh --help" >&2
                exit 2
            }
            repo=$2
            shift 2
            ;;
        --help | -h)
            usage
            exit 0
            ;;
        *)
            echo "reverify: unknown argument '$1'. Run: sh scripts/delivery/reverify-tickets.sh --help" >&2
            exit 2
            ;;
    esac
done

case $limit in
    '' | *[!0-9]* | 0)
        echo "reverify: --limit must be a positive integer, got '$limit'. Run: sh scripts/delivery/reverify-tickets.sh --help" >&2
        exit 2
        ;;
esac

root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
cd "$root"

tab=$(printf '\t')
today=$(date -u +%F)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/reverify.XXXXXX")
trap 'rm -rf "$tmp"' EXIT INT TERM

# More than 30 days untouched, oldest first, capped at --limit.
candidates=$(gh issue list --repo "$repo" --state open --label verified --limit 200 \
    --json number,title,updatedAt --jq '
        [.[] | select((now - (.updatedAt | fromdateiso8601)) > 2592000)
             | {number, title, age: (((now - (.updatedAt | fromdateiso8601)) / 86400) | floor)}]
        | sort_by(.age) | reverse | .[:'"$limit"']
        | .[] | "\(.number)\t\(.age)\t\(.title)"')

if [ -z "$candidates" ]; then
    echo "reverify: none (no verified ticket older than 30d)"
    exit 0
fi

while IFS=$tab read -r num age title; do
    [ -n "$num" ] || continue
    echo "#$num $title (${age}d)"
    [ -n "$dry" ] && continue

    body=$(gh issue view "$num" --repo "$repo" --json body --jq .body)
    printf '%s\n' "$body" | awk '
        { sub(/\r$/, "") }
        /^###[ \t]*Verification commands[ \t]*$/ { sec = 1; next }
        sec && /^### / { exit }
        sec {
            line = $0
            sub(/^[ \t]+/, "", line)
            sub(/[ \t]+$/, "", line)
            if (line != "") print line
        }' >"$tmp/commands"

    if [ ! -s "$tmp/commands" ]; then
        echo "skipped: no commands"
        continue
    fi

    failcmd=''
    failerr=''
    while IFS= read -r cmd; do
        [ -n "$cmd" ] || continue
        status=0
        sh -c "$cmd" >"$tmp/output" 2>&1 || status=$?
        if [ "$status" -ne 0 ]; then
            failcmd=$cmd
            failerr=$(awk 'NF { sub(/^[ \t]+/, ""); print; exit }' "$tmp/output")
            [ -n "$failerr" ] || failerr="exit status $status"
            break
        fi
    done <"$tmp/commands"

    if [ -n "$failcmd" ]; then
        gh issue edit "$num" --repo "$repo" --add-label needs-you >/dev/null
        gh issue comment "$num" --repo "$repo" \
            --body "re-verify failed: \`$failcmd\` → $failerr" >/dev/null
        echo "failed: \`$failcmd\` -> $failerr (needs-you applied)"
    else
        gh issue comment "$num" --repo "$repo" --body "re-verified $today" >/dev/null
        echo "re-verified $today"
    fi
done <<EOF
$candidates
EOF
