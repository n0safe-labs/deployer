#!/bin/sh
# Idempotently sync .github/labels.yml to GitHub labels.
# Usage: scripts/delivery/sync-labels.sh [-R owner/repo]
set -eu

usage() {
    echo "usage: $0 [-R owner/repo]" >&2
}

repo=''
while [ $# -gt 0 ]; do
    case $1 in
        -R)
            [ $# -ge 2 ] || {
                usage
                exit 2
            }
            repo=$2
            shift 2
            ;;
        *)
            usage
            exit 2
            ;;
    esac
done

root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
labels_file="$root/.github/labels.yml"
[ -f "$labels_file" ] || {
    echo "missing $labels_file" >&2
    exit 1
}

if [ -z "$repo" ]; then
    repo=$(gh repo view --json nameWithOwner --jq .nameWithOwner)
fi

# Emit "name<TAB>color<TAB>description" per entry. The YAML is deliberately
# restricted to one plain scalar per line; anything fancier fails loudly.
records=$(
    awk '
        function flush() {
            if (name != "") {
                printf "%s\t%s\t%s\n", name, color, description
                name = ""; color = ""; description = ""
            }
        }
        /^- name:/ {
            flush()
            name = $0; sub(/^- name:[[:space:]]*/, "", name); next
        }
        /^[[:space:]]+color:/ {
            color = $0; sub(/^[[:space:]]+color:[[:space:]]*/, "", color)
            gsub(/"/, "", color); next
        }
        /^[[:space:]]+description:/ {
            description = $0; sub(/^[[:space:]]+description:[[:space:]]*/, "", description)
            gsub(/"/, "", description); next
        }
        END { flush() }
    ' "$labels_file"
)

tab=$(printf '\t')
count=0
while IFS=$tab read -r name color description; do
    [ -n "$name" ] || continue
    case $color in
        [0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]) ;;
        *)
            echo "invalid color for '$name': '$color' (want 6 hex digits)" >&2
            exit 1
            ;;
    esac
    # GitHub rejects a longer description with HTTP 422 and the whole sync dies.
    [ ${#description} -le 100 ] || {
        echo "description too long for '$name' (${#description} > 100): $description" >&2
        exit 1
    }
    gh label create "$name" --color "$color" --description "$description" -R "$repo" --force
    count=$((count + 1))
done <<EOF
$records
EOF

echo "synced $count labels to $repo"
