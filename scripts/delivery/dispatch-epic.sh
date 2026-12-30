#!/bin/sh
# Dispatch the ready tickets of one epic from the pilot chat.
#
# Dry-run first: lists the dispatchable tickets and the summary, starts nothing.
# --apply starts one worker per dispatchable ticket with the same worker-start
# arguments and worktree naming as docs/delivery/automations/spec-dispatch.md,
# then applies `in-progress` and removes `spec-ready`.
#
# Dispatchable: open sub-issue of the epic labelled `spec-ready`, without
# `needs-you` or `blocked`, while the epic has fewer than 3 tickets `in-progress`.
#
# Usage: sh scripts/delivery/dispatch-epic.sh --epic <n> (--dry-run | --apply)
set -eu

repo='n0safe-labs/deployer'
cap=3

usage() {
    cat <<'EOF'
usage: sh scripts/delivery/dispatch-epic.sh --epic <n> (--dry-run | --apply)

  --epic <n>   epic issue number in n0safe-labs/deployer (must carry label epic)
  --dry-run    print `#<n> <title>` per dispatchable ticket and the summary,
               start nothing
  --apply      start one worker per dispatchable ticket, at most 3 - in-progress,
               then apply in-progress and remove spec-ready
  -h, --help   show this help

Summary line: dispatchable: <k>/<total> (cap 3), where total is the epic's
sub-issues and k is capped by the free capacity.

Exit 1 with a named reason when the epic does not exist, is not labelled epic,
or has no dispatchable tickets.

Docs: docs/delivery/BOT.md, docs/delivery/automations/spec-dispatch.md
EOF
}

die() {
    printf 'error: %s\n' "$1" >&2
    exit 1
}

epic=''
mode=''
while [ $# -gt 0 ]; do
    case $1 in
        -h | --help)
            usage
            exit 0
            ;;
        --epic)
            [ $# -ge 2 ] || die "--epic needs an issue number. Next: sh $0 --epic <n> --dry-run"
            epic=$2
            shift 2
            ;;
        --dry-run)
            mode=dry
            shift
            ;;
        --apply)
            mode=apply
            shift
            ;;
        *)
            die "unknown argument '$1'. Next: sh $0 --help"
            ;;
    esac
done

case $epic in
    '' | *[!0-9]*)
        die "--epic needs a positive issue number. Next: sh $0 --epic <n> --dry-run"
        ;;
esac
[ -n "$mode" ] || die "no mode given. Next: sh $0 --epic $epic --dry-run, then --apply"

# 1. The epic exists and is labelled epic.
if ! labels=$(gh issue view "$epic" --repo "$repo" --json labels --jq '[.labels[].name] | join(" ")' 2>/dev/null); then
    die "epic #$epic does not exist in $repo. Next: gh issue list --repo $repo --label epic --json number,title"
fi
case " $labels " in
    *" epic "*) ;;
    *)
        die "#$epic is not labelled epic (labels: ${labels:-none}). Next: gh issue list --repo $repo --label epic --json number,title"
        ;;
esac

# 2. Its sub-issues: number, state, [labels], title.
subs=$(gh api --paginate "repos/$repo/issues/$epic/sub_issues" \
    --jq '.[] | [.number, .state, ("," + ([.labels[].name] | join(",")) + ","), .title] | @tsv' 2>/dev/null) ||
    die "could not list sub-issues of epic #$epic. Next: gh api repos/$repo/issues/$epic/sub_issues"

tab=$(printf '\t')
total=0
active=0
eligible=''
while IFS="$tab" read -r n state lbls title; do
    [ -n "$n" ] || continue
    total=$((total + 1))
    case $lbls in
        *,in-progress,*) active=$((active + 1)) ;;
    esac
    [ "$state" = open ] || continue
    case $lbls in
        *,spec-ready,*) ;;
        *) continue ;;
    esac
    case $lbls in
        *,in-progress,* | *,needs-you,* | *,blocked,*) continue ;;
    esac
    eligible="${eligible}${n}${tab}${lbls}${tab}${title}
"
done <<EOF
$subs
EOF

capacity=$((cap - active))
[ "$capacity" -gt 0 ] || capacity=0

eligible_count=0
if [ -n "$eligible" ]; then
    eligible_count=$(printf '%s' "$eligible" | grep -c . || true)
fi
k=$eligible_count
[ "$k" -le "$capacity" ] || k=$capacity

selected=''
if [ "$k" -gt 0 ]; then
    selected=$(printf '%s' "$eligible" | head -n "$k")
    while IFS="$tab" read -r n lbls title; do
        [ -n "$n" ] || continue
        printf '#%s %s\n' "$n" "$title"
    done <<EOF
$selected
EOF
fi
printf 'dispatchable: %s/%s (cap %s)\n' "$k" "$total" "$cap"

if [ "$k" -eq 0 ]; then
    if [ "$active" -ge "$cap" ]; then
        die "epic #$epic has $active/$cap in-progress; no dispatchable tickets. Next: wait for one to finish, then rerun: sh $0 --epic $epic --dry-run"
    fi
    die "epic #$epic has no dispatchable tickets ($eligible_count of $total are spec-ready without needs-you/blocked). Next: the owner applies spec-ready, then rerun: sh $0 --epic $epic --dry-run"
fi

[ "$mode" = apply ] || exit 0

# 3. Apply: one worker per selected ticket, then move its state label.
tmpdir=$(mktemp -d "${TMPDIR:-/tmp}/dispatch-epic.XXXXXX")
trap 'rm -rf "$tmpdir"' 0 1 2 15

while IFS="$tab" read -r n lbls title; do
    [ -n "$n" ] || continue
    spec="$tmpdir/ticket-$n.md"
    {
        printf '# ticket #%s: %s\n\n' "$n" "$title"
        gh issue view "$n" --repo "$repo" --json body --jq .body
        printf '\n## Gate checklists (docs/delivery/WORKFLOW.md §8)\n\n'
        case $lbls in
            *,ux,*) printf '%s\n' '- UX: every RFD state present in diff; design tokens only; keyboard path; copy matches RFD; before/after screenshots' ;;
        esac
        case $lbls in
            *,dx,*) printf '%s\n' '- DX: `--help` updated; error messages name cause + next command; first-run path works from clean checkout; docs page updated' ;;
        esac
        case $lbls in
            *,reorg,*) printf '%s\n' '- Reorg: one seam per PR; no behavior change; `.quality-baseline.json` unchanged or smaller; codemod repo-wide or not at all' ;;
        esac
        printf '\n## Hand-back contract\n\n'
        printf '%s\n' '- You own only your own worktree; write only inside this ticket'"'"'s Scope paths.'
        printf -- '- Commit, push a branch named `ticket/%s-<slug>`, open ONE PR against `rewrite-v3`\n' "$n"
        printf '  using `.github/pull_request_template.md` with the `- Closes #%s` line filled.\n' "$n"
        printf -- '- Report the PR URL.\n'
    } >"$spec"

    if ! result=$(orca orchestration worker-start --spec-file "$spec" \
        --task-title "ticket #$n: $title" --display-name "ticket #$n" \
        --repo name:deployer --base-branch rewrite-v3 \
        --worktree new-top-level --name "ticket-$n" \
        --agent opencode2 --setup run --json 2>&1); then
        die "worker-start failed for #$n: $result. Next: check 'orca orchestration worker-show' and rerun: sh $0 --epic $epic --apply"
    fi
    id=$(printf '%s' "$result" | jq -r '.. | .dispatchId? // empty' 2>/dev/null | head -n 1) || id=''
    if ! gh issue edit "$n" --repo "$repo" --add-label in-progress --remove-label spec-ready >/dev/null; then
        die "started worker for #$n (dispatch ${id:-?}) but could not change its labels. Next: gh issue edit $n --repo $repo --add-label in-progress --remove-label spec-ready"
    fi
    printf 'dispatched #%s · dispatch %s · worktree ticket-%s · branch ticket/%s-<slug>\n' \
        "$n" "${id:-?}" "$n" "$n"
done <<EOF
$selected
EOF
