#!/usr/bin/env bash
# NET-046: the firewall preflight must name every missing rule with its exact
# command, and `--firewall-check` must refuse (non-zero) instead of warning.
# No test framework: fixture `ufw status` text, asserts, real invocations.
#
#   bash scripts/__tests__/firewall-preflight.test.sh
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
# shellcheck source=../lib/firewall.sh
. "${SCRIPT_DIR}/lib/firewall.sh"

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

pass=0
fail=0
ok() {
    pass=$((pass + 1))
    printf 'ok   %s\n' "$*"
}
bad() {
    fail=$((fail + 1))
    printf 'FAIL %s\n' "$*" >&2
}
check() {
    local name=$1
    shift
    if "$@"; then ok "$name"; else bad "$name"; fi
}

STATUS_ALL='Status: active

To                         Action      From
--                         ------      ----
22/tcp                     ALLOW       Anywhere
80/tcp                     ALLOW       Anywhere
443/tcp                    ALLOW       Anywhere
51820/udp                  ALLOW       Anywhere
3106/tcp on deployer-mesh  ALLOW       Anywhere
2377/tcp                   ALLOW       Anywhere
7946/tcp                   ALLOW       Anywhere
7946/udp                   ALLOW       Anywhere
4789/udp                   ALLOW       Anywhere'

STATUS_MISSING_MESH=$(grep -v '^51820/udp' <<<"$STATUS_ALL")

report=$(firewall_report all <<<"$STATUS_ALL" 2>&1) && rc=0 || rc=$?
check "every rule present passes" test "$rc" -eq 0
check "the report has one line per requirement" test "$(grep -c '^✓' <<<"$report")" -eq 8

report=$(firewall_report all <<<"$STATUS_MISSING_MESH" 2>&1) && rc=0 || rc=$?
check "a missing rule fails the scope" test "$rc" -eq 1
check "the missing rule is named" grep -q '✗ udp/51820' <<<"$report"
check "the exact command is printed" grep -q 'run: ufw allow 51820/udp' <<<"$report"
check "present rules are not reported as missing" bash -c '! grep -q "✗ tcp/80" <<<"$1"' _ "$report"

# F-04: the peer door rule is scoped to the mesh interface, because the agent binds one address.
report=$(firewall_report mesh <<<"$STATUS_ALL" 2>&1) && rc=0 || rc=$?
check "the scoped peer-door rule is recognised" grep -q '✓ tcp/3106 on deployer-mesh' <<<"$report"

unscoped=$(firewall_report mesh <<<"Status: active
51820/udp                  ALLOW       Anywhere
3106/tcp                   ALLOW       Anywhere" 2>&1) && rc=0 || rc=$?
check "an unscoped 3106 rule does not satisfy the peer door" test "$rc" -eq 1
check "the unscoped case names the scoped command" grep -q 'ufw allow in on deployer-mesh to any port 3106 proto tcp' <<<"$unscoped"

# ufw prints an IPv6 copy of every rule; it must satisfy the same requirement, `(v6)` and all.
v6=$(firewall_report mesh <<<"Status: active
51820/udp                  ALLOW       Anywhere
3106/tcp (v6) on deployer-mesh  ALLOW  Anywhere (v6)" 2>&1) && rc=0 || rc=$?
check "the IPv6 copy of the scoped rule satisfies it" test "$rc" -eq 0

# A ufw rule may cover several ports and may omit the protocol (tcp implied).
multi=$(firewall_report direct <<<"Status: active
80,443/tcp                 ALLOW       Anywhere" 2>&1) && rc=0 || rc=$?
check "a combined 80,443/tcp rule satisfies both ports" test "$rc" -eq 0

# 51820/tcp must NOT satisfy the WireGuard requirement.
wrong_proto=$(firewall_report mesh <<<"Status: active
51820/tcp                  ALLOW       Anywhere" 2>&1) && rc=0 || rc=$?
check "the protocol is part of the rule" test "$rc" -eq 1

# The scope selects the requirements: mesh alone ignores the edge ports.
mesh_only=$(firewall_missing_rules mesh <<<"Status: active" 2>&1)
check "mesh scope checks the WireGuard rule and the peer door" test "$(wc -l <<<"$mesh_only")" -eq 2

# The machine-readable form carries the exact command, unchanged.
missing=$(firewall_missing_rules all <<<"Status: active" 2>&1)
check "missing rules name the command" grep -q $'^51820\tudp\tufw allow 51820/udp\t' <<<"$missing"

# ── the installer hook (`--firewall-check`) ────────────────────────────────
fake="${WORK}/bin"
mkdir -p "$fake"
printf '%s\n' '#!/bin/sh' "cat '${WORK}/status'" >"${fake}/ufw"
chmod +x "${fake}/ufw"

printf '%s\n' "$STATUS_ALL" >"${WORK}/status"
if PATH="${fake}:${PATH}" "${SCRIPT_DIR}/install.sh" --firewall-check >"${WORK}/out" 2>&1; then
    ok "--firewall-check exits 0 when every rule is present"
else
    bad "--firewall-check exits 0 when every rule is present"
fi

printf '%s\n' "$STATUS_MISSING_MESH" >"${WORK}/status"
if PATH="${fake}:${PATH}" "${SCRIPT_DIR}/install.sh" --firewall-check >"${WORK}/out" 2>&1; then
    bad "--firewall-check refuses a missing rule"
else
    ok "--firewall-check refuses a missing rule"
fi
check "the refusal names the rule" grep -q 'udp/51820' "${WORK}/out"
check "the refusal names the command" grep -q 'ufw allow 51820/udp' "${WORK}/out"

printf '%s\n' 'Status: inactive' >"${WORK}/status"
if PATH="${fake}:${PATH}" "${SCRIPT_DIR}/install.sh" --firewall-check >"${WORK}/out" 2>&1; then
    bad "--firewall-check refuses to guess when ufw is inactive"
else
    ok "--firewall-check refuses to guess when ufw is inactive"
fi
check "the inactive case says why" grep -q 'not active' "${WORK}/out"

# The install preflight warns and continues; --check must still succeed with a
# missing rule (it never changes the firewall and a single node still runs).
fake_bin="${WORK}/bin-all"
mkdir -p "$fake_bin"
for tool in docker ss modinfo; do
    printf '%s\n' '#!/bin/sh' 'exit 0' >"${fake_bin}/${tool}"
    chmod +x "${fake_bin}/${tool}"
done
printf '%s\n' '#!/bin/sh' "cat '${WORK}/status'" >"${fake_bin}/ufw"
chmod +x "${fake_bin}/ufw"
printf '%s\n' 'Status: active' >"${WORK}/status"
if PATH="${fake_bin}:${PATH}" "${SCRIPT_DIR}/install.sh" --check --dry-run --project firewall-test >"${WORK}/out" 2>&1; then
    ok "the install preflight continues when a rule is missing"
else
    bad "the install preflight continues when a rule is missing"
fi
check "the warning names the WireGuard command" grep -q 'ufw allow 51820/udp' "${WORK}/out"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
