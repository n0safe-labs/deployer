#!/usr/bin/env bash
# Runnable check for the one start-order rule, and the two ways it was broken.
#
# No test framework and no Docker daemon: the facts are textual and stable, and a
# compose file that reintroduces the ring must fail here rather than hang a stack
# for an hour at "Up (health: starting)".
#
#   bash scripts/__tests__/compose-start-order.test.sh
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
DEV="${ROOT}/infra/docker/compose/docker-compose.services.dev.yml"
SUPERVISED="${ROOT}/infra/docker/compose/docker-compose.services.dev-supervised.yml"
PROD="${ROOT}/infra/docker/compose/docker-compose.prod.yml"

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

# ── 1. NOBODY WAITS FOR THE WIZARD ────────────────────────────────────────
# Setup is a view: it exits 0 when the gate answers `already-configured`, so a
# `depends_on: setup-*: service_healthy` waits for a container that stopped on
# purpose. The pattern matches a DEPENDS_ON entry (6 spaces), not the service
# definition (2 spaces).
for file in "$DEV" "$SUPERVISED" "$PROD"; do
    if grep -Eq '^ {6}(setup-dev|setup-prod):$' "$file"; then
        bad "$(basename "$file"): a service depends_on setup, which exits when configured"
    else
        ok "$(basename "$file"): nothing depends_on setup"
    fi
done

# ── 2. THE ENTRYPOINT'S ONBOARDING WAIT IS A NO-OP ────────────────────────
# It pointed at the BFF's readiness, and the BFF is released LAST by the gate:
# svc-* -> bff -> gate -> svc-*. The gate is the only authority now.
if grep -q 'WAIT_FOR_SETUP_URL: ${WAIT_FOR_SETUP_URL:-}' "$DEV"; then
    ok 'dev: the onboarding wait is empty by default'
else
    bad 'dev: WAIT_FOR_SETUP_URL still defaults to a URL (the gate is the authority)'
fi

# ── 3. THE GATE ITSELF IS A DEPENDENCY OF THE TIER ────────────────────────
# Every app asks it before binding, so it must be healthy first.
if [ "$(grep -c 'svc-orchestrator:' "$DEV")" -ge 6 ]; then
    ok 'dev: the tier waits on the boot authority'
else
    bad 'dev: not every tier app depends_on svc-orchestrator'
fi

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
