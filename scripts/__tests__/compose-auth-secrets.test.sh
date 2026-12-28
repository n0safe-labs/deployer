#!/usr/bin/env bash
# Static guard: every dev tier app agrees on the dev auth/claim secrets, the
# shared common base carries no dev defaults (production shares it), and the
# production compose never gets a dev default.
#
#   bash scripts/__tests__/compose-auth-secrets.test.sh
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
DEV="${ROOT}/infra/docker/compose/docker-compose.services.dev.yml"
DEV_TOP="${ROOT}/infra/docker/compose/docker-compose.dev.yml"
SERVICES="${ROOT}/infra/docker/compose/common/api/docker-compose.config.services.yml"
PROD="${ROOT}/infra/docker/compose/docker-compose.prod.yml"

# Print one 2-space-indented service block from a compose file.
service_block() {
    awk -v wanted="$2" '
        /^services:[[:space:]]*$/ { in_services = 1; next }
        in_services && /^[^[:space:]]/ { in_services = 0 }
        in_services && $0 ~ ("^  " wanted ":[[:space:]]*$") {
            in_block = 1
            print
            next
        }
        in_block && /^  [^[:space:]]/ { in_block = 0 }
        in_block { print }
    ' "$1"
}

# Print one top-level key block (e.g. an x- anchor) from a compose file.
top_block() {
    awk -v wanted="$2" '
        $0 ~ ("^" wanted ":[[:space:]]") { in_block = 1; print; next }
        in_block && /^[^[:space:]]/ { exit }
        in_block { print }
    ' "$1"
}

block_has() {
    printf '%s\n' "$1" | grep -Eq "$2"
}

env_value() {
    printf '%s\n' "$1" |
        grep -E "^[[:space:]]+$2:[[:space:]]*" |
        head -n 1 |
        sed -E "s/^[[:space:]]+$2:[[:space:]]*//" || true
}

merges_anchor() {
    block_has "$1" '<<:[[:space:]]*(\[[^]]*\*onboarding-gate([^A-Za-z0-9_-]|$)|[*]onboarding-gate([[:space:]]|$))'
}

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

# ── 1. THE DEV ANCHOR EXISTS AND DECLARES ALL THREE SECRETS ────────────────
anchor=$(top_block "$DEV" x-onboarding-gate)
if [ -n "$anchor" ]; then
    ok 'dev: x-onboarding-gate anchor found'
else
    bad 'dev: x-onboarding-gate anchor not found'
fi

for key in AUTH_SECRET BETTER_AUTH_SECRET ACTOR_CLAIM_SECRET; do
    value=$(env_value "$anchor" "$key")
    if [ -n "$value" ] && block_has "$value" ':-dev-only-[^}]+}'; then
        ok "dev anchor: $key has an explicit non-empty dev-only default"
    else
        bad "dev anchor: $key missing or lacks a non-empty dev-only default"
    fi
done

auth_default=$(env_value "$anchor" AUTH_SECRET)
better_default=$(env_value "$anchor" BETTER_AUTH_SECRET)
claim_default=$(env_value "$anchor" ACTOR_CLAIM_SECRET)
if [ "$auth_default" = "$better_default" ]; then
    ok 'dev anchor: AUTH_SECRET and BETTER_AUTH_SECRET use the same default'
else
    bad 'dev anchor: AUTH_SECRET and BETTER_AUTH_SECRET differ'
fi
if [ "$auth_default" != "$claim_default" ]; then
    ok 'dev anchor: AUTH_SECRET and ACTOR_CLAIM_SECRET use separate keys'
else
    bad 'dev anchor: AUTH_SECRET and ACTOR_CLAIM_SECRET share one key'
fi

# ── 2. ORCHESTRATOR MERGES THE ANCHOR (AND KEEPS ITS EXPLICIT OVERRIDE) ────
orch=$(service_block "$DEV" svc-orchestrator)
orch_merge=$(printf '%s\n' "$orch" | grep -E '^[[:space:]]+<<:' | head -n 1 || true)
if block_has "$orch_merge" '\[[^]]*\*onboarding-gate' &&
    block_has "$orch_merge" '\*service-db' &&
    block_has "$orch_merge" '\]'; then
    ok 'svc-orchestrator dev: merges [*onboarding-gate, *service-db]'
else
    bad 'svc-orchestrator dev: does not merge *onboarding-gate alongside *service-db'
fi
if block_has "$orch" "WAIT_FOR_SETUP_URL:[[:space:]]*(''|\"\")"; then
    ok 'svc-orchestrator dev: keeps explicit WAIT_FOR_SETUP_URL empty override'
else
    bad 'svc-orchestrator dev: explicit WAIT_FOR_SETUP_URL empty override lost'
fi

# ── 3. EVERY DEV TIER APP HAS THE SAME THREE DEV DEFAULTS ──────────────────
verify_app() {
    local label="$1" block="$2"
    local key expected declared merged
    merged=0
    if merges_anchor "$block"; then merged=1; fi
    for key in AUTH_SECRET BETTER_AUTH_SECRET ACTOR_CLAIM_SECRET; do
        expected=$(env_value "$anchor" "$key")
        declared=$(env_value "$block" "$key")
        if [ -n "$declared" ]; then
            if [ "$declared" = "$expected" ]; then
                ok "$label: declares identical dev default for $key"
            else
                bad "$label: $key value differs from the dev anchor"
            fi
        elif [ "$merged" -eq 1 ]; then
            ok "$label: inherits dev default for $key via *onboarding-gate"
        else
            bad "$label: neither merges *onboarding-gate nor declares $key"
        fi
    done
}

bff_dev=$(service_block "$DEV_TOP" bff)
if [ -n "$bff_dev" ]; then
    verify_app 'bff dev' "$bff_dev"
else
    bad 'bff dev: service block not found'
fi

for app in svc-health svc-identity svc-project svc-runtime svc-fleet svc-agent svc-jobs svc-orchestrator \
    svc-execution-worker svc-delivery-worker svc-maintenance-worker svc-reconciliation-worker; do
    block=$(service_block "$DEV" "$app")
    if [ -n "$block" ]; then
        verify_app "$app dev" "$block"
    else
        bad "$app dev: service block not found"
    fi
done

# ── 4. COMMON BASE HAS NO DEV LITERAL DEFAULTS ─────────────────────────────
if grep -q 'dev-only-' "$SERVICES"; then
    bad 'common api base: contains a dev-only- literal default'
else
    ok 'common api base: no dev-only- literal default'
fi
common=$(top_block "$SERVICES" x-api-service-common)
if [ "$(env_value "$common" AUTH_SECRET)" = '${AUTH_SECRET:-}' ] &&
    [ "$(env_value "$common" BETTER_AUTH_SECRET)" = '${AUTH_SECRET:-}' ] &&
    [ "$(env_value "$common" ACTOR_CLAIM_SECRET)" = '${ACTOR_CLAIM_SECRET:-}' ]; then
    ok 'common api base: auth/claim envs are empty-default placeholders'
else
    bad 'common api base: auth/claim envs are not empty-default placeholders'
fi

# ── 5. PRODUCTION COMPOSE NEVER GETS DEV DEFAULTS ──────────────────────────
if [ -r "$PROD" ]; then
    if grep -q 'dev-only-' "$PROD"; then
        bad 'prod compose: contains a dev-only- literal default'
    else
        ok 'prod compose: no dev-only- literal default'
    fi
    if [ -r "$SERVICES" ] && grep -q 'dev-only-' "$SERVICES"; then
        bad 'prod compose base: dev-only- literal could reach production'
    else
        ok 'prod compose base: no dev-only- literal can reach production'
    fi
else
    ok 'prod compose: not readable, skipped'
fi

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
