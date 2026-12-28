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
PROD="${ROOT}/infra/docker/compose/docker-compose.prod.yml"
DEV_TOP="${ROOT}/infra/docker/compose/docker-compose.dev.yml"
NODE_AGENT="${ROOT}/infra/docker/compose/common/node-agent/docker-compose.config.yml"
SERVICES="${ROOT}/infra/docker/compose/common/api/docker-compose.config.services.yml"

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

# Fail unless a top-level volume is declared with the literal name.
has_literal_volume() {
    awk -v wanted="$2" '
        /^volumes:[[:space:]]*$/ { in_volumes = 1; next }
        in_volumes && /^[^[:space:]]/ { in_volumes = 0 }
        in_volumes && $0 ~ ("^  " wanted ":[[:space:]]*$") { found = 1; next }
        found && /^    name:[[:space:]]*/ {
            sub(/^    name:[[:space:]]*/, "")
            if ($0 == wanted) ok = 1
            found = 0
        }
        END { exit(ok ? 0 : 1) }
    ' "$1"
}

block_has() {
    printf '%s\n' "$1" | grep -Eq "$2"
}

block_lacks() {
    ! printf '%s\n' "$1" | grep -Eq "$2"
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

# ── 1. NOBODY WAITS FOR THE WIZARD ────────────────────────────────────────
# Setup is a view: it exits 0 when the gate answers `already-configured`, so a
# `depends_on: setup-*: service_healthy` waits for a container that stopped on
# purpose. The pattern matches a DEPENDS_ON entry (6 spaces), not the service
# definition (2 spaces).
for file in "$DEV" "$PROD"; do
    if grep -Eq '^ {6}(setup-dev|setup-prod):$' "$file"; then
        bad "$(basename "$file"): a service depends_on setup, which exits when configured"
    else
        ok "$(basename "$file"): nothing depends_on setup"
    fi
done

# ── 2. THE ENTRYPOINT'S ONBOARDING WAIT IS A NO-OP ────────────────────────
# It pointed at the BFF's readiness, and the BFF is released LAST by the gate:
# svc-* -> bff -> gate -> svc-*. The gate is the only authority now.
# shellcheck disable=SC2016 # the single quotes are intentional: match the literal placeholder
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

# ── 4. SECRET PROJECTION MOUNT (P0-3 phase 3 + per-app v3 segmentation) ───
# Node agent owns the base projection volume RW at NODE_AGENT_SECRETS_DIR and
# each per-app volume RW at NODE_AGENT_SECRETS_DIR/apps/<app>. Every scheduled
# tier app gets ONLY its own per-app volume RO at /run/deployer-secrets, with
# NODE_CONFIG_PROJECTION_APP=<app>, must not also list the shared local DB, and
# keeps projection env/volume on the dev override so any extends base stays
# deferred. The orchestrator is the one phase-4 exception for `/app/data`.
PROJECTION_APPS="health identity project bff fleet runtime agent jobs"
agent_block=$(service_block "$NODE_AGENT" node-agent)
if block_has "$agent_block" 'deployer-node-secrets:/var/lib/deployer/node-secrets([[:space:]]|$)'; then
    ok 'node-agent: mounts deployer-node-secrets RW at /var/lib/deployer/node-secrets'
else
    bad 'node-agent: missing RW deployer-node-secrets mount at /var/lib/deployer/node-secrets'
fi
if block_has "$agent_block" 'NODE_AGENT_SECRETS_DIR:[[:space:]]*/var/lib/deployer/node-secrets'; then
    ok 'node-agent: sets NODE_AGENT_SECRETS_DIR'
else
    bad 'node-agent: missing NODE_AGENT_SECRETS_DIR'
fi
for app in $PROJECTION_APPS; do
    if block_has "$agent_block" "deployer-node-secrets-${app}:/var/lib/deployer/node-secrets/apps/${app}([[:space:]]|\$)"; then
        ok "node-agent: mounts deployer-node-secrets-${app} RW at /var/lib/deployer/node-secrets/apps/${app}"
    else
        bad "node-agent: missing RW deployer-node-secrets-${app} mount at /var/lib/deployer/node-secrets/apps/${app}"
    fi
done
for file in "$DEV" "$PROD"; do
    if has_literal_volume "$file" deployer-node-secrets; then
        ok "$(basename "$file"): declares deployer-node-secrets with literal name"
    else
        bad "$(basename "$file"): deployer-node-secrets volume missing or not literal"
    fi
    for app in $PROJECTION_APPS; do
        if has_literal_volume "$file" "deployer-node-secrets-${app}"; then
            ok "$(basename "$file"): declares deployer-node-secrets-${app} with literal name"
        else
            bad "$(basename "$file"): deployer-node-secrets-${app} volume missing or not literal"
        fi
    done
done

for app in svc-health svc-identity svc-project svc-runtime svc-fleet svc-agent svc-jobs; do
    bare=${app#svc-}
    base=$(service_block "$SERVICES" "$app")
    dev=$(service_block "$DEV" "$app")
    if [ -n "$base" ]; then
        ok "$app base: service block found"
    else
        bad "$app base: service block not found (awk extraction empty)"
    fi
    if [ -n "$dev" ]; then
        ok "$app dev: service block found"
    else
        bad "$app dev: service block not found (awk extraction empty)"
    fi
    if block_lacks "$base" 'api_local_db_data|:/app/data([[:space:]]|$)'; then
        ok "$app base: no shared local DB mount"
    else
        bad "$app base: still mounts shared local DB (would leak to extends)"
    fi
    if block_lacks "$base" 'NODE_CONFIG_SOURCE|NODE_LOCAL_DB_ENABLED|NODE_CONFIG_PROJECTION_APP|deployer-node-secrets'; then
        ok "$app base: projection env/volume not on the extends base"
    else
        bad "$app base: projection config leaks via extends/base"
    fi
    dev_secret_mounts=$(printf '%s\n' "$dev" | grep -Eo 'deployer-node-secrets(-[a-z]+)?:[^[:space:]]+' || true)
    if [ "$dev_secret_mounts" = "deployer-node-secrets-${bare}:/run/deployer-secrets:ro" ]; then
        ok "$app dev: mounts only own deployer-node-secrets-${bare} RO at /run/deployer-secrets"
    else
        bad "$app dev: expected exactly deployer-node-secrets-${bare}:/run/deployer-secrets:ro (no base or sibling volume)"
    fi
    if block_has "$dev" 'NODE_CONFIG_SOURCE:[[:space:]]*["'\'']?projection["'\'']?' &&
        block_has "$dev" 'NODE_LOCAL_DB_ENABLED:[[:space:]]*["'\'']?false["'\'']?' &&
        block_has "$dev" "NODE_CONFIG_PROJECTION_APP:[[:space:]]*[\"']?${bare}[\"']?([[:space:]]|\$)"; then
        ok "$app dev: sets projection source, app name and disables local DB"
    else
        bad "$app dev: missing NODE_CONFIG_SOURCE=projection, NODE_CONFIG_PROJECTION_APP=${bare} or NODE_LOCAL_DB_ENABLED=false"
    fi
    for pair in "common $app:$base" "dev override $app:$dev"; do
        label=${pair%%:*}
        block=${pair#*:}
        if block_lacks "$block" 'api_local_db_data|:/app/data([[:space:]]|$)'; then
            ok "$label: projection service lists no local DB mount"
        else
            bad "$label: projection-enabled service still lists api_local_db_data or /app/data"
        fi
    done
    if block_has "$dev" 'NODE_AGENT_SOCKET:[[:space:]]*'; then
        ok "$app dev: sets NODE_AGENT_SOCKET (projection identity precondition)"
    else
        bad "$app dev: missing NODE_AGENT_SOCKET"
    fi
    if block_has "$dev" 'deployer-node-agent-run:/run/deployer-node'; then
        ok "$app dev: mounts deployer-node-agent-run at /run/deployer-node"
    else
        bad "$app dev: missing deployer-node-agent-run mount at /run/deployer-node"
    fi
    if [ "$app" = "svc-runtime" ] || [ "$app" = "svc-fleet" ]; then
        if block_has "$dev" 'NODE_AGENT_ADMIN_SOCKET:[[:space:]]*'; then
            ok "$app dev: sets NODE_AGENT_ADMIN_SOCKET (admin-door app)"
        else
            bad "$app dev: missing NODE_AGENT_ADMIN_SOCKET"
        fi
        if block_has "$dev" 'deployer-node-agent-admin:/run/deployer-node-admin'; then
            ok "$app dev: mounts deployer-node-agent-admin at /run/deployer-node-admin"
        else
            bad "$app dev: missing deployer-node-agent-admin mount at /run/deployer-node-admin"
        fi
    fi
done

# Standalone purpose workers: each has its own package/build args/tag in the
# common base and a dev override with the worker role/scope, logical-base
# secret mount and projection. No worker reaches into a base service via
# `extends`, and maintenance-worker lives in services.dev (not docker-compose.dev.yml).
for spec in "svc-execution-worker:execution:runtime:3108" \
    "svc-delivery-worker:delivery:identity:3109" \
    "svc-maintenance-worker:maintenance:bff:3110" \
    "svc-reconciliation-worker:reconciliation:fleet:3111"; do
    IFS=: read -r worker scope base_scope port <<< "$spec"
    base=$(service_block "$SERVICES" "$worker")
    dev=$(service_block "$DEV" "$worker")
    if [ -n "$base" ]; then
        ok "$worker base: service block found"
    else
        bad "$worker base: service block not found (awk extraction empty)"
    fi
    if [ -n "$dev" ]; then
        ok "$worker dev: service block found in services.dev"
    else
        bad "$worker dev: service block missing from services.dev"
    fi
    if [ -z "$(service_block "$DEV_TOP" "$worker")" ]; then
        ok "$worker: not declared in docker-compose.dev.yml top-level"
    else
        bad "$worker: still declared in docker-compose.dev.yml (belongs in services.dev/common)"
    fi
    if block_lacks "$dev" 'extends:'; then
        ok "$worker dev: does not extend a base service"
    else
        bad "$worker dev: still extends a base service instead of standalone worker definition"
    fi
    if block_has "$base" "^[[:space:]]+- APP=@deployer/worker-${scope}([[:space:]]|\$)" &&
        block_has "$base" "^[[:space:]]+- APP_SRC_DIR=workers/${scope}([[:space:]]|\$)" &&
        block_has "$base" "worker-${scope}:latest" &&
        block_lacks "$base" 'svc-[a-z]+:latest'; then
        ok "$worker base: own APP=@deployer/worker-${scope}, APP_SRC_DIR=workers/${scope}, tag worker-${scope}:latest"
    else
        bad "$worker base: missing own package/source/worker tag (or still uses a base service tag)"
    fi
    if block_has "$base" "^[[:space:]]+APP_PORT:[[:space:]]*['\"]?${port}['\"]?([[:space:]]|\$)" &&
        block_has "$base" "^[[:space:]]+OTEL_SERVICE_NAME:[[:space:]]*['\"]?svc-${scope}-worker['\"]?([[:space:]]|\$)" &&
        block_has "$base" "^[[:space:]]+SERVICE_NAME:[[:space:]]*['\"]?svc-${scope}-worker['\"]?([[:space:]]|\$)" &&
        block_has "$base" 'dep_output_dev:/app/dep-output:ro'; then
        ok "$worker base: shared env (APP_PORT=$port, OTEL/SERVICE_NAME=svc-${scope}-worker) and dep_output mount"
    else
        bad "$worker base: missing APP_PORT=$port, OTEL_SERVICE_NAME/SERVICE_NAME=svc-${scope}-worker or dep_output mount"
    fi
    if block_lacks "$base" 'NODE_CONFIG_SOURCE|NODE_LOCAL_DB_ENABLED|NODE_CONFIG_PROJECTION_APP|deployer-node-secrets|api_local_db_data|:/app/data([[:space:]]|\$)'; then
        ok "$worker base: no dev projection env/secret volumes/local DB mount"
    else
        bad "$worker base: projection env/secret volumes/local DB mount leaked into base"
    fi
    if [ "$base_scope" = "runtime" ]; then
        if block_has "$base" 'api_uploads_dev:/app/uploads' &&
            block_has "$base" '/var/run/docker.sock:/var/run/docker.sock' &&
            block_has "$base" 'scanner-runner:/app/infra/docker/scanner-runner:ro' &&
            block_has "$base" 'TRIVY_CACHE_DIR:' &&
            block_has "$base" 'SCANNER_CACHE_VOLUME:'; then
            ok "$worker base: runtime-base mounts/socket/scanner env match svc-runtime"
        else
            bad "$worker base: missing runtime-base uploads/socket/scanner mount or scanner cache env"
        fi
    elif [ "$base_scope" = "fleet" ]; then
        if block_has "$base" '/var/run/docker.sock:/var/run/docker.sock' &&
            block_lacks "$base" 'api_uploads_dev|scanner-runner:/app/infra/docker/scanner-runner'; then
            ok "$worker base: docker socket matches svc-fleet (no uploads/scanner)"
        else
            bad "$worker base: missing fleet-base docker socket or unexpected uploads/scanner mount"
        fi
    elif block_lacks "$base" '/var/run/docker.sock|api_uploads_dev|scanner-runner:/app/infra/docker/scanner-runner'; then
        ok "$worker base: no socket/uploads/scanner mount (non-engine base scope)"
    else
        bad "$worker base: unexpected socket/uploads/scanner mount for non-engine base scope"
    fi
    dev_secret_mounts=$(printf '%s\n' "$dev" | grep -Eo 'deployer-node-secrets(-[a-z]+)?:[^[:space:]]+' || true)
    if [ "$dev_secret_mounts" = "deployer-node-secrets-${base_scope}:/run/deployer-secrets:ro" ]; then
        ok "$worker dev: mounts only base-scope deployer-node-secrets-${base_scope}:/run/deployer-secrets:ro"
    else
        bad "$worker dev: expected exactly deployer-node-secrets-${base_scope}:/run/deployer-secrets:ro (no worker-specific/base or sibling volume)"
    fi
    case "$base_scope" in
        runtime|identity|fleet)
            if block_has "$dev" "^[[:space:]]+NODE_AGENT_ADMIN_SOCKET:[[:space:]]*" &&
                block_has "$dev" 'deployer-node-agent-admin:/run/deployer-node-admin'; then
                ok "$worker dev: admin socket env+mount for ${base_scope} base"
            else
                bad "$worker dev: missing admin socket env/mount for ${base_scope} base"
            fi
            ;;
        bff)
            if block_lacks "$dev" 'NODE_AGENT_ADMIN_SOCKET|deployer-node-agent-admin'; then
                ok "$worker dev: no admin socket env/mount (bff base)"
            else
                bad "$worker dev: unexpected admin socket env/mount (bff base)"
            fi
            ;;
    esac
    if block_has "$dev" "^[[:space:]]+DEPLOYER_PROCESS_ROLE:[[:space:]]*['\"]?worker['\"]?([[:space:]]|\$)" &&
        block_has "$dev" "^[[:space:]]+DEPLOYER_WORKER_SCOPE:[[:space:]]*['\"]?${scope}['\"]?([[:space:]]|\$)" &&
        block_has "$dev" "^[[:space:]]+MESH_ADVERTISE_HOST:[[:space:]]*['\"]?svc-${scope}-worker['\"]?([[:space:]]|\$)" &&
        block_has "$dev" "^[[:space:]]+NODE_CONFIG_SOURCE:[[:space:]]*['\"]?projection['\"]?([[:space:]]|\$)" &&
        block_has "$dev" "^[[:space:]]+NODE_LOCAL_DB_ENABLED:[[:space:]]*['\"]?false['\"]?([[:space:]]|\$)" &&
        block_has "$dev" "^[[:space:]]+NODE_CONFIG_PROJECTION_APP:[[:space:]]*['\"]?${base_scope}['\"]?([[:space:]]|\$)" &&
        block_has "$dev" "container_name:.*-${worker}-dev" &&
        block_has "$dev" 'deployer-node-agent-run:/run/deployer-node' &&
        block_lacks "$dev" '^    ports:'; then
        ok "$worker dev: worker role/scope, mesh name, base projection ${base_scope}, run mount and no published ports"
    else
        bad "$worker dev: missing role/scope/MESH/projection ${base_scope}/run mount/no published ports contract"
    fi
    if [ "$scope" = "maintenance" ]; then
        if block_has "$base" '^[[:space:]]+BFF_INTERNAL_URL:[[:space:]]*\$\{BFF_INTERNAL_URL:-http://bff:\$\{BFF_PORT:-3007\}\}$' &&
            block_has "$base" '^[[:space:]]+OBSERVABILITY_BACKGROUND_API_KEY:[[:space:]]*\$\{OBSERVABILITY_BACKGROUND_API_KEY:-\}$' &&
            block_lacks "$dev" 'DB_SERVICE|SERVICE_DB_|BFF_PORT:|API_PORT:|deployer-node-secrets-platform'; then
            ok 'maintenance-worker: BFF_INTERNAL_URL bff:3007 + background key in base, no DB_SERVICE/SERVICE_DB or port override in dev'
        else
            bad 'maintenance-worker: expected BFF_INTERNAL_URL/background key in base and no DB_SERVICE/SERVICE_DB/BFF/API port override in dev'
        fi
        if block_has "$dev" '^      - shared$'; then
            ok 'maintenance-worker dev: joins shared network like bff'
        else
            bad 'maintenance-worker dev: missing shared network (logical bff base)'
        fi
    fi
done

bff_dev=$(service_block "$DEV_TOP" bff)
if [ -n "$bff_dev" ]; then
    ok 'bff: service block found'
else
    bad 'bff: service block not found (awk extraction empty)'
fi
if block_lacks "$bff_dev" 'api_local_db_data|:/app/data([[:space:]]|$)'; then
    ok 'bff: projection service lists no local DB mount'
else
    bad 'bff: still lists api_local_db_data or /app/data'
fi
bff_dev_secret_mounts=$(printf '%s\n' "$bff_dev" | grep -Eo 'deployer-node-secrets(-[a-z]+)?:[^[:space:]]+' || true)
if [ "$bff_dev_secret_mounts" = 'deployer-node-secrets-bff:/run/deployer-secrets:ro' ]; then
    ok 'bff: mounts only own deployer-node-secrets-bff RO at /run/deployer-secrets'
else
    bad 'bff: expected exactly deployer-node-secrets-bff:/run/deployer-secrets:ro (no base or sibling volume)'
fi
if block_has "$bff_dev" 'NODE_CONFIG_SOURCE:[[:space:]]*["'\'']?projection["'\'']?' &&
    block_has "$bff_dev" 'NODE_LOCAL_DB_ENABLED:[[:space:]]*["'\'']?false["'\'']?' &&
    block_has "$bff_dev" 'NODE_CONFIG_PROJECTION_APP:[[:space:]]*["'\'']?bff["'\'']?([[:space:]]|$)'; then
    ok 'bff: sets projection source, app name and disables local DB'
else
    bad 'bff: missing NODE_CONFIG_SOURCE=projection, NODE_CONFIG_PROJECTION_APP=bff or NODE_LOCAL_DB_ENABLED=false'
fi
if block_has "$bff_dev" 'NODE_AGENT_SOCKET:[[:space:]]*'; then
    ok 'bff: sets NODE_AGENT_SOCKET'
else
    bad 'bff: missing NODE_AGENT_SOCKET'
fi
if block_has "$bff_dev" 'deployer-node-agent-run:/run/deployer-node'; then
    ok 'bff: mounts deployer-node-agent-run at /run/deployer-node'
else
    bad 'bff: missing deployer-node-agent-run mount at /run/deployer-node'
fi
if block_lacks "$bff_dev" 'NODE_AGENT_ADMIN_SOCKET|deployer-node-agent-admin'; then
    ok 'bff: has no admin socket env or volume'
else
    bad 'bff: unexpectedly has admin socket env or volume'
fi
if block_lacks "$bff_dev" 'DB_SERVICE|SERVICE_DB_|PLATFORM_DB_' &&
    block_has "$bff_dev" '^[[:space:]]+AUTH_PROVIDER:[[:space:]]*\$\{AUTH_PROVIDER:-remote\}$' &&
    block_has "$bff_dev" '^[[:space:]]+AUTH_SERVICE_URL:[[:space:]]*\$\{AUTH_SERVICE_URL:-http://svc-identity:3102\}$'; then
    ok 'bff: no DB_SERVICE/SERVICE_DB_/PLATFORM_DB credentials, remote auth'
else
    bad 'bff: has DB credentials or lacks remote AUTH_PROVIDER/AUTH_SERVICE_URL'
fi

# Mandatory split topology: no shared-mode / per-service / platform mode env.
for file in "$DEV" "$DEV_TOP" "$PROD" "$SERVICES"; do
    if grep -Eq 'SERVICE_DB_MODE|PLATFORM_DB_MODE|SERVICE_DB_[A-Z]+_MODE' "$file"; then
        bad "$(basename "$file"): legacy database mode variable present"
    else
        ok "$(basename "$file"): no legacy database mode variable"
    fi
done

# Phase-4 exception: only the compose-run orchestrator keeps `/app/data`; no
# scheduled tier app gets the shared local DB.
orch_base=$(service_block "$SERVICES" svc-orchestrator)
orch_dev=$(service_block "$DEV" svc-orchestrator)
orch_prod=$(service_block "$PROD" svc-orchestrator)
if block_has "$orch_base" 'api_local_db_data_dev:/app/data' &&
    block_has "$orch_dev" 'api_local_db_data_dev:/app/data'; then
    ok 'svc-orchestrator dev/base: keeps /app/data RW (phase-4 exception)'
else
    bad 'svc-orchestrator dev/base: missing /app/data RW mount (phase-4 exception)'
fi
if block_has "$orch_prod" 'api_local_db_data_prod:/app/data'; then
    ok 'svc-orchestrator prod: keeps /app/data RW (phase-4 exception)'
else
    bad 'svc-orchestrator prod: missing /app/data RW mount (phase-4 exception)'
fi
for pair in "dev orchestrator:$orch_dev" "prod orchestrator:$orch_prod"; do
    label=${pair%%:*}
    block=${pair#*:}
    svc_missing=""
    for svc in identity project runtime fleet health; do
        upper=$(printf '%s' "$svc" | tr '[:lower:]' '[:upper:]')
        block_has "$block" "SERVICE_DB_${upper}_PASSWORD:" || svc_missing="${svc_missing} ${upper}_PASSWORD"
        block_has "$block" "SERVICE_DB_${upper}_URL:" || svc_missing="${svc_missing} ${upper}_URL"
    done
    if block_lacks "$block" 'SERVICE_DB_BFF_(PASSWORD|URL):' &&
        block_lacks "$block" 'ORCHESTRATOR_RUNS_INSTALL' &&
        [ -z "$svc_missing" ]; then
        ok "$label: carries all five services' DB credentials, no BFF database credentials or install flag"
    else
        bad "$label: missing five-service DB credentials (${svc_missing:-none}), still carries BFF database credentials, or retains ORCHESTRATOR_RUNS_INSTALL"
    fi
done
for check in "dev top|$DEV_TOP|0" "services dev|$DEV|1" "services base|$SERVICES|1" "prod|$PROD|1"; do
    IFS='|' read -r label file expected <<< "$check"
    count=$(grep -Ec 'api_local_db_data[a-z_]*:/app/data' "$file" || true)
    if [ "$count" -eq "$expected" ]; then
        ok "$label: exactly $expected shared local DB mount(s)"
    else
        bad "$label: expected $expected shared local DB mount(s), found $count"
    fi
done

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
