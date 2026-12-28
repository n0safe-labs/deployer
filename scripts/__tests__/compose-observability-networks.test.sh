#!/usr/bin/env bash
# R0.5 / DL-047 + DL-048 guard: observability names and the Drizzle gateway DB
# host must resolve from the containers that dial them.
#
# Static checks need no Docker daemon (textual contract). `--live` runs
# READ-ONLY checks against already-running containers after the integrator has
# recreated them; it never starts, stops or restarts anything.
#
#   bash scripts/__tests__/compose-observability-networks.test.sh
#   bash scripts/__tests__/compose-observability-networks.test.sh --live
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
OBS="${ROOT}/infra/docker/compose/common/observability/docker-compose.config.yml"
GW="${ROOT}/infra/docker/compose/common/drizzle-gateway/docker-compose.config.yml"
DEV="${ROOT}/infra/docker/compose/docker-compose.services.dev.yml"
DEV_TOP="${ROOT}/infra/docker/compose/docker-compose.dev.yml"
API="${ROOT}/infra/docker/compose/common/api/docker-compose.config.services.yml"
TIER_APPS="svc-orchestrator svc-health svc-identity svc-project svc-runtime svc-fleet svc-agent svc-jobs svc-execution-worker svc-delivery-worker svc-maintenance-worker svc-reconciliation-worker"
EDGE_APPS="bff dashboard-dev setup-dev"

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

block_has() {
    printf '%s\n' "$1" | grep -Eq "$2"
}

block_lacks() {
    ! printf '%s\n' "$1" | grep -Eq "$2"
}

# Has the service a network attached with a literal alias on that network?
service_has_network_alias() {
    awk -v svc="$2" -v net="$3" -v alias="$4" '
        /^services:[[:space:]]*$/ { in_services = 1; next }
        in_services && /^[^[:space:]]/ { in_services = 0 }
        in_services && $0 ~ ("^  " svc ":[[:space:]]*$") { in_svc = 1; next }
        in_svc && /^  [^[:space:]]/ { in_svc = 0 }
        in_svc && $0 ~ ("^    networks:[[:space:]]*$") { in_nets = 1; next }
        in_nets && /^    [^[:space:]]/ { in_nets = 0; in_net = 0 }
        in_nets && /^      [^[:space:]#]/ {
            name = $0
            sub(/^      /, "", name)
            sub(/:.*/, "", name)
            in_net = (name == net)
            next
        }
        in_net && $0 ~ ("^          - " alias "[[:space:]]*$") { found = 1 }
        END { exit(found ? 0 : 1) }
    ' "$1"
}

# Has the service a network attached (list or mapping form)?
service_has_network() {
    awk -v svc="$2" -v net="$3" '
        /^services:[[:space:]]*$/ { in_services = 1; next }
        in_services && /^[^[:space:]]/ { in_services = 0 }
        in_services && $0 ~ ("^  " svc ":[[:space:]]*$") { in_svc = 1; next }
        in_svc && /^  [^[:space:]]/ { in_svc = 0 }
        in_svc && $0 ~ ("^    networks:[[:space:]]*$") { in_nets = 1; next }
        in_nets && /^    [^[:space:]]/ { in_nets = 0 }
        in_nets && $0 ~ ("^      - " net "[[:space:]]*$") { found = 1 }
        in_nets && $0 ~ ("^      " net ":") { found = 1 }
        END { exit(found ? 0 : 1) }
    ' "$1"
}

# Every port published by the service is bound to loopback.
service_ports_loopback_or_none() {
    awk -v svc="$2" '
        /^services:[[:space:]]*$/ { in_services = 1; next }
        in_services && /^[^[:space:]]/ { in_services = 0 }
        in_services && $0 ~ ("^  " svc ":[[:space:]]*$") { in_svc = 1; next }
        in_svc && /^  [^[:space:]]/ { in_svc = 0 }
        in_svc && $0 ~ ("^    ports:[[:space:]]*$") { in_ports = 1; next }
        in_ports && /^    [^[:space:]]/ { in_ports = 0 }
        in_ports && /^      - / {
            pubs = 1
            if ($0 !~ /127\.0\.0\.1:/) bad = 1
        }
        END { exit(bad ? 1 : 0) }
    ' "$1"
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

# ── Observability is attached to the tier networks with stable aliases ─────
for pair in "otel-collector:otel-collector" "tempo:tempo"; do
    svc=${pair%%:*}
    alias=${pair##*:}
    block=$(service_block "$OBS" "$svc")
    if [ -n "$block" ]; then
        ok "observability: $svc service block found"
    else
        bad "observability: $svc service block missing"
    fi
    for net in deployer_platform app_network_dev; do
        if service_has_network_alias "$OBS" "$svc" "$net" "$alias"; then
            ok "observability: $svc on $net with alias $alias"
        else
            bad "observability: $svc missing $net alias $alias"
        fi
    done
    if service_ports_loopback_or_none "$OBS" "$svc"; then
        ok "observability: $svc publishes only loopback host ports"
    else
        bad "observability: $svc has a non-loopback host port"
    fi
done

if grep -q 'path: ./common/observability/docker-compose.config.yml' "$DEV"; then
    ok 'dev: includes the observability compose file'
else
    bad 'dev: observability compose file not included'
fi
if block_has "$(cat "$DEV")" '^    name: deployer-platform[[:space:]]*$' &&
    block_has "$(cat "$DEV")" '^    name: \$\{COMPOSE_PROJECT_NAME:-nextjs-nestjs\}_app_network_dev[[:space:]]*$'; then
    ok 'dev: declares deployer_platform + app_network_dev networks'
else
    bad 'dev: tier network declarations changed; observability attachment names will drift'
fi

# ── Every tier app shares those two networks ───────────────────────────────
for app in $TIER_APPS; do
    for net in deployer_platform app_network_dev; do
        if service_has_network "$DEV" "$app" "$net"; then
            ok "$app: attached to $net"
        else
            bad "$app: not attached to $net (cannot resolve observability alias)"
        fi
    done
done
for app in $EDGE_APPS; do
    for net in deployer_platform app_network_dev; do
        if service_has_network "$DEV_TOP" "$app" "$net"; then
            ok "$app: attached to $net"
        else
            bad "$app: not attached to $net (cannot resolve observability alias)"
        fi
    done
done

# ── Tier env defaults use the aliases above ────────────────────────────────
if grep -Eq 'OTEL_EXPORTER_OTLP_ENDPOINT: \$\{OTEL_EXPORTER_OTLP_ENDPOINT:-http://otel-collector:4318\}' "$API"; then
    ok 'api defaults: OTEL_EXPORTER_OTLP_ENDPOINT targets otel-collector:4318'
else
    bad 'api defaults: OTEL_EXPORTER_OTLP_ENDPOINT no longer targets http://otel-collector:4318'
fi
if grep -Eq 'OBSERVABILITY_TRACE_QUERY_URL: \$\{OBSERVABILITY_TRACE_QUERY_URL:-http://tempo:3200\}' "$API"; then
    ok 'api defaults: OBSERVABILITY_TRACE_QUERY_URL targets tempo:3200'
else
    bad 'api defaults: OBSERVABILITY_TRACE_QUERY_URL no longer targets http://tempo:3200'
fi

# ── Drizzle gateway resolves the DB alias on its attached network ──────────
if service_has_network_alias "$DEV" global-db shared global-db &&
    service_has_network_alias "$DEV" global-db shared compose-global-db; then
    ok 'global-db on shared: carries global-db + compose-global-db aliases'
else
    bad 'global-db on shared: missing global-db/compose-global-db alias for the gateway'
fi
if service_has_network "$DEV" drizzle-gateway shared; then
    ok 'drizzle-gateway: attached to shared'
else
    bad 'drizzle-gateway: no longer attached to shared'
fi
gw_block=$(service_block "$DEV" drizzle-gateway)
if block_has "$gw_block" 'DATABASE_URL_Deployer: .*@\$\{MANAGED_GLOBAL_DB_HOST:-global-db\}:5432/'; then
    ok 'drizzle-gateway: DSN default host is global-db (resolves on shared)'
else
    bad 'drizzle-gateway: DSN default host is not global-db'
fi
gw_base=$(service_block "$GW" drizzle-gateway)
if block_has "$gw_base" 'Bun\.SQL' && block_has "$gw_base" 'select 1' && block_has "$gw_base" 'healthcheck:'; then
    ok 'drizzle-gateway: healthcheck runs a real DB query'
else
    bad 'drizzle-gateway: healthcheck is not a DB connectivity probe'
fi
if service_ports_loopback_or_none "$GW" drizzle-gateway; then
    ok 'drizzle-gateway: publishes only loopback host port'
else
    bad 'drizzle-gateway: has a non-loopback host port'
fi

# ── Optional live read-only smoke after integrator recreation ──────────────
if [ "${1:-}" = "--live" ]; then
    PROJECT=${COMPOSE_PROJECT_NAME:-nextjs-nestjs}
    TIER="${PROJECT}-svc-identity-dev"
    COLLECTOR="${PROJECT}-otel-collector-dev"
    TEMPO="${PROJECT}-tempo-dev"
    GATEWAY="${PROJECT}-drizzle-gateway"
    for c in "$TIER" "$COLLECTOR" "$TEMPO" "$GATEWAY"; do
        if [ "$(docker inspect --format '{{.State.Running}}' "$c" 2>/dev/null || true)" = "true" ]; then
            ok "live: $c running"
        else
            bad "live: $c not running (recreate the stack first; this check is read-only)"
        fi
    done
    if docker exec "$TIER" sh -c 'getent hosts otel-collector >/dev/null && getent hosts tempo >/dev/null' 2>/dev/null; then
        ok 'live: tier resolves otel-collector + tempo'
    else
        bad 'live: tier cannot resolve otel-collector/tempo (was the tier or observability container recreated?)'
    fi
    if docker exec "$TIER" curl -fsS --max-time 5 http://tempo:3200/ready >/dev/null 2>&1; then
        ok 'live: tier reaches http://tempo:3200/ready'
    else
        bad 'live: tier cannot reach http://tempo:3200/ready'
    fi
    if docker exec "$TIER" curl -sS -o /dev/null --max-time 5 http://otel-collector:4318/ >/dev/null 2>&1; then
        ok 'live: tier reaches http://otel-collector:4318'
    else
        bad 'live: tier cannot reach http://otel-collector:4318'
    fi
    if docker exec "$GATEWAY" bun -e 'let ok=false;try{const sql=new Bun.SQL({url:process.env.DATABASE_URL_Deployer,max:1,connectionTimeout:3});try{await sql`select 1`;ok=true}finally{await sql.close()}}catch(e){console.error(String(e?.message??e).replace(/\/\/[^@]+@/,"//***@"))}process.exit(ok?0:1)' 2>/dev/null; then
        ok 'live: drizzle-gateway queries its configured database'
    else
        bad 'live: drizzle-gateway cannot query its configured database'
    fi
    if [ "$(docker inspect --format '{{.State.Health.Status}}' "$GATEWAY" 2>/dev/null || true)" = "healthy" ]; then
        ok 'live: drizzle-gateway healthcheck reports healthy'
    else
        bad 'live: drizzle-gateway healthcheck not healthy'
    fi
fi

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
