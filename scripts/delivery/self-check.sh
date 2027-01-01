#!/bin/sh
# Repo-side consistency check for the delivery state machine.
#
# Asserts that the four places which define the system still agree:
#   .github/labels.yml          the taxonomy
#   .github/ISSUE_TEMPLATE/*    the forms the owner fills
#   docs/delivery/templates/*   the bodies the bot files via `gh --body-file`
#   docs/delivery/automations/* the eight automations, wired by name
#   docs/delivery/WORKFLOW.md   the normative tables
#   docs/delivery/persona/SOUL.md  the bot persona (with --bot)
#
# Usage: scripts/delivery/self-check.sh [--live | --bot | --help]
#   --live  also compares against GitHub labels and the wired Orca automations.
#   --bot   also checks the installed bot persona against docs/delivery/persona/SOUL.md
#           (override the install path with DEPLOYER_BOT_SOUL).
#   --help  print this usage.
set -eu

live=''
bot=''
case ${1:-} in
    --live) live=1 ;;
    --bot) bot=1 ;;
    --help | -h)
        sed -n '3,16s/^# \{0,1\}//p' "$0"
        exit 0
        ;;
    '') ;;
    *)
        echo "usage: $0 [--live | --bot | --help]" >&2
        exit 2
        ;;
esac

root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
cd "$root"

fail=0
checks=0
ok() { checks=$((checks + 1)); }
bad() {
    checks=$((checks + 1))
    fail=$((fail + 1))
    echo "FAIL: $1" >&2
}

[ -f .github/labels.yml ] || { echo "FAIL: missing .github/labels.yml" >&2; exit 1; }
[ -f docs/delivery/WORKFLOW.md ] || { echo "FAIL: missing docs/delivery/WORKFLOW.md" >&2; exit 1; }

# 1. Label names are unique and every one is documented in WORKFLOW §1.
labels=$(sed -n 's/^- name: *//p' .github/labels.yml | tr -d '"')
[ -n "$labels" ] || bad "labels.yml lists no labels"
dupes=$(printf '%s\n' "$labels" | sort | uniq -d)
[ -z "$dupes" ] && ok || bad "duplicate label names: $(echo "$dupes" | tr '\n' ' ')"

while IFS= read -r label; do
    [ -n "$label" ] || continue
    grep -q "\`$label\`" docs/delivery/WORKFLOW.md && ok || bad "label '$label' is not in WORKFLOW §1"
done <<EOF
$labels
EOF

# 2. Every form field has a heading in the matching CLI body, and vice versa.
for pair in ticket.yml:ticket.md epic.yml:epic.md; do
    form=.github/ISSUE_TEMPLATE/${pair%:*}
    body=docs/delivery/templates/${pair#*:}
    [ -f "$form" ] || bad "missing $form"
    [ -f "$body" ] || bad "missing $body"
    [ -f "$form" ] && [ -f "$body" ] || continue

    fields=$(sed -n 's/^ *label: *//p' "$form" | tr -d '"')
    while IFS= read -r field; do
        [ -n "$field" ] || continue
        grep -qx "### $field" "$body" && ok || bad "$body has no '### $field' heading for $form"
    done <<EOF
$fields
EOF

    # A heading in the body that no form asks for is a field the owner never fills.
    while IFS= read -r heading; do
        [ -n "$heading" ] || continue
        printf '%s\n' "$fields" | grep -qx "$heading" && ok || bad "$body adds unknown heading '### $heading'"
    done <<EOF
$(sed -n 's/^### //p' "$body")
EOF
done

# 3. Automation files: name, trigger, body; unique names; all documented in §4.
for file in docs/delivery/automations/*.md; do
    [ -f "$file" ] || { bad "no automation files"; break; }
    name=$(sed -n '1s/^# //p' "$file")
    trigger=$(sed -n '2s/^Trigger: //p' "$file")
    [ -n "$name" ] && ok || bad "$file: line 1 must be '# <automation name>'"
    [ -n "$trigger" ] && ok || bad "$file: line 2 must be 'Trigger: <spec>'"
    awk 'body && NF { found = 1 } /^$/ { body = 1 } END { exit found ? 0 : 1 }' "$file" &&
        ok || bad "$file: empty prompt body"
    grep -q "\`$name\`" docs/delivery/WORKFLOW.md && ok || bad "automation '$name' is not in WORKFLOW §4"
    # Events that follow one pull request are refused repo-wide; they belong in
    # docs/delivery/procedures/pr-watch.md, armed per PR.
    # Verified against the running Orca: these four refuse a repo-wide rule.
    if printf '%s' "$trigger" | grep -qE 'github\.(pr_conflicted|ci_passed|ci_finished|workflow_finished)( |$)'; then
        case $trigger in
            *subject=*) ok ;;
            *) bad "$file: '$trigger' needs subject=<owner/repo#n> or run=<link>; use the per-PR watch instead" ;;
        esac
    fi
done

automation_count=$(ls docs/delivery/automations/*.md 2>/dev/null | wc -l | tr -d ' ')
[ "$automation_count" -ge 6 ] && ok || bad "only $automation_count automation files, expected 6"

# 4. The RFD template keeps the sections the design flow depends on.
for section in 'Problem' 'Flow' 'States' 'Copy' 'A11y' 'DX' 'Reorg' 'Tickets' 'Out of scope' 'Verification'; do
    grep -q "^#* *$section\|$section" docs/architecture-design/RFD-TEMPLATE.md &&
        ok || bad "RFD-TEMPLATE.md lost its '$section' section"
done

# 5. Optional: the live world agrees with the files.
if [ -n "$live" ]; then
    gh_labels=$(gh label list -R n0safe-labs/deployer --limit 200 --json name --jq '.[].name' 2>/dev/null || true)
    if [ -z "$gh_labels" ]; then
        bad "--live: could not list GitHub labels (gh auth?)"
    else
        while IFS= read -r label; do
            [ -n "$label" ] || continue
            printf '%s\n' "$gh_labels" | grep -qx "$label" && ok || bad "--live: label '$label' missing on GitHub"
        done <<EOF
$labels
EOF
    fi

    orca_names=$(orca automations list --json 2>/dev/null |
        python3 -c 'import json,sys
try:
    d = json.load(sys.stdin)
except Exception:
    sys.exit(0)
for a in d.get("result", {}).get("automations", []):
    print(a.get("name", ""))' || true)
    if [ -z "$orca_names" ]; then
        bad "--live: could not list Orca automations"
    else
        for file in docs/delivery/automations/*.md; do
            name=$(sed -n '1s/^# //p' "$file")
            printf '%s\n' "$orca_names" | grep -qx "$name" && ok || bad "--live: automation '$name' is not wired in Orca"
        done
    fi
fi

# 5. Optional: the installed bot persona agrees with the repo copy, clause by clause.
if [ -n "$bot" ]; then
    repo_persona=docs/delivery/persona/SOUL.md
    installed=${DEPLOYER_BOT_SOUL:-$HOME/.orca/bots/deployer-warden/SOUL.md}
    if [ ! -f "$installed" ]; then
        checks=$((checks + 1))
        echo "WARN: no installed persona at $installed (compare with $repo_persona, copy it manually); skipping persona check" >&2
    elif [ ! -f "$repo_persona" ]; then
        bad "missing $repo_persona"
    else
        drift=$(python3 - "$repo_persona" "$installed" <<'PY'
import sys

def clauses(path):
    out, name, buf = [], "(preamble)", []
    for line in open(path, encoding="utf-8").read().splitlines():
        if line.startswith("## "):
            out.append((name, "\n".join(buf).strip()))
            name, buf = line[3:].strip(), []
        else:
            buf.append(line)
    out.append((name, "\n".join(buf).strip()))
    return dict(out)

repo, inst = clauses(sys.argv[1]), clauses(sys.argv[2])
for name in list(repo) + [n for n in inst if n not in repo]:
    a, b = repo.get(name), inst.get(name)
    if a != b:
        state = "missing from installed" if a is None else "missing from repo" if b is None else "differs"
        print(f"{name}: {state} ({sys.argv[1]} vs {sys.argv[2]})")
PY
)
        if [ -n "$drift" ]; then
            while IFS= read -r line; do
                [ -n "$line" ] || continue
                checks=$((checks + 1))
                fail=$((fail + 1))
                echo "FAIL: persona clause $line; install with: cp $repo_persona $installed" >&2
            done <<EOF
$drift
EOF
        else
            ok
            echo "persona: in sync"
        fi
    fi
fi

if [ "$fail" -ne 0 ]; then
    echo "delivery: $fail of $checks checks failed" >&2
    exit 1
fi
echo "delivery: ok ($checks checks)"
