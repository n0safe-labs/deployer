#!/usr/bin/env bash
# Runnable check for scripts/delivery/dispatch-epic.sh — no network, no real gh.
#
# A stub `gh` serves one epic's sub-issues; a stub `orca` records worker-start calls.
#
#   bash scripts/__tests__/dispatch-epic.test.sh
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
SCRIPT="$ROOT/scripts/delivery/dispatch-epic.sh"
TMP=$(mktemp -d "${TMPDIR:-/tmp}/dispatch-epic-test.XXXXXX")
trap 'rm -rf "$TMP"' EXIT

fail=0
ok() { printf 'ok   %s\n' "$*"; }
bad() {
    fail=$((fail + 1))
    printf 'FAIL %s\n' "$*" >&2
}

mkdir -p "$TMP/bin"
cat >"$TMP/bin/gh" <<'EOF'
#!/bin/sh
# gh issue view <n> --repo ... --json labels --jq ... -> labels for the #56 epic only
# gh api .../sub_issues --jq ... -> tab-separated fixtures from $FIXTURE
case "$1 $2" in
    'issue view')
        case "$3" in
            56) printf 'epic rfd\n' ;;
            57) printf 'ticket dx\n' ;;
            99) exit 1 ;;
        esac
        ;;
    'api --paginate')
        case "$3" in
            repos/n0safe-labs/deployer/issues/56/sub_issues) cat "$FIXTURE" ;;
            *) exit 1 ;;
        esac
        ;;
    'issue edit') printf '%s\n' "$*" >>"$ACTIONS" ;;
    *) exit 1 ;;
esac
EOF
cat >"$TMP/bin/orca" <<'EOF'
#!/bin/sh
printf '%s\n' "$*" >>"$ACTIONS"
echo '{"dispatchId":"d-123"}'
EOF
chmod +x "$TMP/bin/gh" "$TMP/bin/orca"
export PATH="$TMP/bin:$PATH"
export ACTIONS="$TMP/actions"
: >"$ACTIONS"
export FIXTURE="$TMP/fixture"
tabs=$(printf '\t')
row() { printf '%s\t%s\t%s\t%s\n' "$1" "$2" "$3" "$4" >>"$FIXTURE"; }

# Fixture: 5 sub-issues — two dispatchable, one blocked, one needs-you, one in-progress.
: >"$FIXTURE"
row 57 open ',ticket,dx,spec-ready,' 'ready one'
row 58 open ',ticket,dx,spec-ready,blocked,' 'blocked one'
row 59 open ',ticket,dx,spec-ready,needs-you,' 'needs-eye'
row 60 open ',ticket,dx,in-progress,' 'already running'
row 61 open ',ticket,dx,spec-ready,' 'ready two'
row 62 closed ',ticket,dx,spec-ready,' 'closed one'

out=$(sh "$SCRIPT" --epic 56 --dry-run)
printf '%s\n' "$out"
[ "$(printf '%s\n' "$out" | grep -c '^#')" -eq 2 ] && ok 'dry-run lists the two dispatchable tickets' || bad 'expected 2 ticket lines'
printf '%s\n' "$out" | grep -qx '#57 ready one' && ok '#57 listed' || bad '#57 missing'
printf '%s\n' "$out" | grep -qx '#61 ready two' && ok '#61 listed' || bad '#61 missing'
printf '%s\n' "$out" | grep -q '^dispatchable: 2/6 (cap 3)$' && ok 'summary counts 2/6' || bad 'bad summary'
[ ! -s "$ACTIONS" ] && ok 'dry-run starts nothing' || bad 'dry-run touched actions'

# Apply starts one worker per dispatchable ticket and moves labels.
out=$(sh "$SCRIPT" --epic 56 --apply)
printf '%s\n' "$out"
starts=$(grep -c '^orchestration worker-start' "$ACTIONS" || true)
[ "$starts" -eq 2 ] && ok 'apply starts 2 workers' || bad "expected 2 worker-starts, got $starts"
grep -q -- '--name ticket-57 --agent opencode2 --setup run' "$ACTIONS" && ok 'worktree naming matches spec-dispatch' || bad 'wrong worker-start args'
grep -q -- '--add-label in-progress --remove-label spec-ready' "$ACTIONS" && ok 'applies in-progress and removes spec-ready' || bad 'labels not moved'
[ "$(grep -c -- '--add-label in-progress --remove-label spec-ready' "$ACTIONS")" -eq 2 ] && ok 'labels moved once per ticket' || bad 'label move count wrong'

# Cap: 3 in-progress leaves 0 capacity -> exit 1.
: >"$ACTIONS"
: >"$FIXTURE"
for n in 70 71 72; do row "$n" open ',ticket,in-progress,' "busy $n"; done
row 73 open ',ticket,spec-ready,' 'waiting'
if out=$(sh "$SCRIPT" --epic 56 --dry-run 2>&1); then bad 'at cap must exit 1'; else
    printf '%s\n' "$out" | grep -q '3/3 in-progress' && ok 'cap names the reason' || bad 'cap error unnamed'
fi

# Mixed capacity: 2 in-progress leaves 1 slot; 2 eligible -> dispatchable 1/5.
: >"$FIXTURE"
row 80 open ',ticket,in-progress,' 'busy'
row 81 open ',ticket,in-progress,' 'busy'
row 82 open ',ticket,spec-ready,' 'ready a'
row 83 open ',ticket,spec-ready,' 'ready b'
row 84 open ',ticket,done,' 'other'
out=$(sh "$SCRIPT" --epic 56 --dry-run)
printf '%s\n' "$out" | grep -q '^dispatchable: 1/5 (cap 3)$' && ok 'capacity caps to 3 - in_progress' || bad 'wrong capped summary'
[ "$(printf '%s\n' "$out" | grep -c '^#')" -eq 1 ] && ok 'only one ticket at partial capacity' || bad 'wrong ticket count at partial capacity'

# Named errors.
if out=$(sh "$SCRIPT" --epic 57 --dry-run 2>&1); then bad 'non-epic must exit 1'; else
    printf '%s\n' "$out" | grep -q 'not labelled epic' && ok 'non-epic error names the cause' || bad 'non-epic error unnamed'
fi
if out=$(sh "$SCRIPT" --epic 99 --dry-run 2>&1); then bad 'missing epic must exit 1'; else
    printf '%s\n' "$out" | grep -q 'does not exist' && ok 'missing epic error names the cause' || bad 'missing error unnamed'
fi
: >"$FIXTURE"
row 90 open ',ticket,' 'no state'
if out=$(sh "$SCRIPT" --epic 56 --dry-run 2>&1); then bad 'no dispatchable must exit 1'; else
    printf '%s\n' "$out" | grep -q 'no dispatchable tickets' && ok 'empty error names the cause' || bad 'empty error unnamed'
fi

# --help documents the script.
sh "$SCRIPT" --help | grep -q -- '--apply' && ok '--help covers --apply' || bad '--help missing --apply'

printf '\n%s checks failed\n' "$fail"
[ "$fail" -eq 0 ]
