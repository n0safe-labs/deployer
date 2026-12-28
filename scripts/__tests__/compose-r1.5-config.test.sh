#!/usr/bin/env bash
# R1.5 config guard: DL-053 (DEPLOYER_WEB_TARGET), DL-055 (API/BFF port
# contract), DL-058/DL-059 (dashboard production standalone mode + watch paths),
# and DL-044 (BFF/API watch churn).
#
# Renders compose configs offline with `docker compose config`; no Docker daemon
# is required. Runs from a temp directory so a developer's local `.env` cannot
# leak into the no-env production case.
#
#   bash scripts/__tests__/compose-r1.5-config.test.sh
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
DEV="infra/docker/compose/docker-compose.dev.yml"
SERVICES="infra/docker/compose/docker-compose.services.dev.yml"
PROD="infra/docker/compose/docker-compose.prod.yml"
DASH_CFG="infra/docker/compose/common/dashboard/docker-compose.config.dev.yml"
SETUP_DEV_CFG="infra/docker/compose/common/setup/docker-compose.config.dev.yml"
SETUP_PROD_CFG="infra/docker/compose/common/setup/docker-compose.config.prod.yml"
API_BASE_CFG="infra/docker/compose/common/api/docker-compose.config.services.yml"
DOCKERFILE_PROD="infra/docker/builder/api/Dockerfile.api.prod"
ENV_EXAMPLE="${ROOT}/.env.example"
ENV_PROD_EXAMPLE="${ROOT}/.env.prod.example"

for file in "$DEV" "$SERVICES" "$PROD" "$DASH_CFG" "$SETUP_DEV_CFG" \
    "$SETUP_PROD_CFG" "$API_BASE_CFG" "$DOCKERFILE_PROD" \
    "$ENV_EXAMPLE" "$ENV_PROD_EXAMPLE"; do
    file="${file#"$ROOT"/}"
    if [ ! -f "$ROOT/$file" ]; then
        echo "FAIL missing file: $file" >&2
        exit 1
    fi
done

if ! command -v docker >/dev/null 2>&1; then
    echo 'FAIL docker CLI is required for `docker compose config`' >&2
    exit 1
fi
if ! command -v jq >/dev/null 2>&1; then
    echo 'FAIL jq is required to read rendered compose JSON' >&2
    exit 1
fi

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/noenv"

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

assert_eq() {
    local actual=$1 expected=$2 label=$3
    if [ "$actual" = "$expected" ]; then
        ok "$label"
    else
        bad "$label (got '$actual', want '$expected')"
    fi
}

assert_jq() {
    local file=$1 expr=$2 label=$3
    if jq -e "$expr" "$file" >/dev/null 2>&1; then
        ok "$label"
    else
        bad "$label"
    fi
}

url_port() {
    local url=$1
    printf '%s\n' "${url##*:}"
}

# Render one compose file with COMPOSE_PROFILES=all and a clean relevant env.
# Extra arguments are KEY=VALUE assignments passed after `env -u` (shell env
# wins over --env-file, matching Compose precedence).
render() {
    local envfile=$1 file=$2
    shift 2
    local -a clean_env=(
        -u COMPOSE_PROFILES -u COMPOSE_PROJECT_NAME
        -u BFF_PORT -u API_PORT -u SETUP_API_PORT -u SETUP_API_URL
        -u SETUP_API_HOST -u DEPLOYER_SETUP_API_PORT
        -u DEPLOYER_SETUP_API_HOST -u DEPLOYER_WEB_TARGET
        -u DEPLOYER_API_URL -u DEPLOYER_WEB_PORT -u DASHBOARD_PORT
        -u NEXT_PUBLIC_APP_PORT -u NEXT_PUBLIC_API_URL -u NEXT_PUBLIC_APP_URL
        -u SETUP_CLAIM_TOKEN -u AUTH_SECRET -u ACTOR_CLAIM_SECRET
        -u AUTH_BASE_DOMAIN -u DEPLOYER_PREFIX
    )
    if [ -n "$envfile" ]; then
        (
            cd "$WORK/noenv"
            env "${clean_env[@]}" "$@" docker compose \
                --env-file "$envfile" -f "$ROOT/$file" \
                --profile all config --format json
        )
    else
        (
            cd "$WORK/noenv"
            env "${clean_env[@]}" "$@" docker compose \
                -f "$ROOT/$file" --profile all config --format json
        )
    fi
}

# ── 1. DEV: DEPLOYER_WEB_TARGET contract (DL-053) ──────────────────────────
DEV_JSON="$WORK/dev.json"
if ! render "$ENV_EXAMPLE" "$DEV" > "$DEV_JSON"; then
    bad 'dev compose render failed'
    exit 1
fi
ok 'dev compose render succeeds with --env-file .env.example'

assert_jq "$DEV_JSON" '.services["dashboard-dev"] != null' \
    'dev: dashboard-dev service exists in rendered config'
assert_jq "$DEV_JSON" '
    [.services[]
     | select(.environment != null and (.environment | has("DEPLOYER_WEB_TARGET")))
     | .environment.DEPLOYER_WEB_TARGET]
    | length > 0 and all(.[]; . == "dashboard-dev")
' 'dev: every container resolves DEPLOYER_WEB_TARGET to dashboard-dev'
assert_jq "$DEV_JSON" '
    [.services[]
     | select(.environment != null and .environment.DEPLOYER_WEB_TARGET == "web-dev")]
    | length == 0
' 'dev: no container renders DEPLOYER_WEB_TARGET=web-dev'
for svc in bff svc-health svc-identity svc-project svc-runtime svc-orchestrator svc-fleet svc-agent svc-jobs \
    svc-execution-worker svc-delivery-worker svc-maintenance-worker svc-reconciliation-worker; do
    assert_eq "$(jq -r --arg s "$svc" '.services[$s].environment.DEPLOYER_WEB_TARGET // "<missing>"' "$DEV_JSON")" \
        dashboard-dev "dev: $svc DEPLOYER_WEB_TARGET=dashboard-dev"
done

DEV_EMPTY_JSON="$WORK/dev-empty-target.json"
if ! render "$ENV_EXAMPLE" "$DEV" DEPLOYER_WEB_TARGET= > "$DEV_EMPTY_JSON"; then
    bad 'dev compose render with explicit empty DEPLOYER_WEB_TARGET failed'
else
    ok 'dev: explicit empty DEPLOYER_WEB_TARGET renders'
    assert_jq "$DEV_EMPTY_JSON" '
        [.services[]
         | select(.environment != null and (.environment | has("DEPLOYER_WEB_TARGET")))
         | .environment.DEPLOYER_WEB_TARGET]
        | length > 0 and all(.[]; . == "")
    ' 'dev: explicit empty DEPLOYER_WEB_TARGET stays empty (disables web route)'
    assert_jq "$DEV_EMPTY_JSON" '
        [.services[]
         | select(.environment != null and .environment.DEPLOYER_WEB_TARGET == "dashboard-dev")]
        | length == 0
    ' 'dev: explicit empty DEPLOYER_WEB_TARGET does not fall back to dashboard-dev'
fi

# ── 2. DEV: canonical BFF_PORT=3007 single source (DL-055) ─────────────────
check_dev_ports() {
    local file=$1 expected=$2 label=$3
    assert_eq "$(jq -r '.services.bff.environment.APP_PORT' "$file")" "$expected" \
        "$label: bff APP_PORT=$expected"
    assert_eq "$(jq -r '.services.bff.environment.BFF_PORT' "$file")" "$expected" \
        "$label: bff BFF_PORT=$expected"
    assert_eq "$(jq -r '.services.bff.environment.API_PORT' "$file")" "$expected" \
        "$label: bff API_PORT=$expected"
    assert_eq "$(jq -r '.services["dashboard-dev"].environment.API_URL' "$file")" \
        "http://bff:$expected" "$label: dashboard API_URL uses bff:$expected"
    assert_eq "$(jq -r '.services["setup-dev"].environment.SETUP_API_URL' "$file")" \
        "http://bff:$expected" "$label: setup SETUP_API_URL uses bff:$expected"
    assert_eq "$(jq -r '.services["svc-orchestrator"].environment.SETUP_API_URL' "$file")" \
        "http://bff:$expected" "$label: orchestrator SETUP_API_URL uses bff:$expected"
    assert_eq "$(jq -r '.services["svc-orchestrator"].environment.SETUP_API_PORT' "$file")" "$expected" \
        "$label: orchestrator SETUP_API_PORT=$expected"
    assert_eq "$(jq -r '.services["svc-orchestrator"].environment.API_PORT' "$file")" "$expected" \
        "$label: orchestrator API_PORT=$expected"
    assert_eq "$(jq -r '.services["svc-fleet"].environment.DEPLOYER_API_URL' "$file")" \
        "http://bff:$expected" "$label: fleet DEPLOYER_API_URL uses bff:$expected"
}
check_dev_ports "$DEV_JSON" 3007 'dev default'

DEV_3009_JSON="$WORK/dev-3009.json"
if ! render "$ENV_EXAMPLE" "$DEV" BFF_PORT=3009 > "$DEV_3009_JSON"; then
    bad 'dev compose render with BFF_PORT=3009 failed'
else
    ok 'dev: BFF_PORT=3009 render succeeds'
    check_dev_ports "$DEV_3009_JSON" 3009 'dev BFF_PORT=3009'
fi

# ── 3. PROD: canonical API_PORT/SETUP_API_PORT=3005 (DL-055) ───────────────
PROD_NOENV_JSON="$WORK/prod-noenv.json"
PROD_EXAMPLE_JSON="$WORK/prod-example.json"
if ! render '' "$PROD" > "$PROD_NOENV_JSON"; then
    bad 'prod compose render with no env failed'
else
    ok 'prod compose render succeeds with no env'
fi
if ! render "$ENV_PROD_EXAMPLE" "$PROD" > "$PROD_EXAMPLE_JSON"; then
    bad 'prod compose render with --env-file .env.prod.example failed'
else
    ok 'prod compose render succeeds with --env-file .env.prod.example'
fi

check_prod_ports() {
    local file=$1 expected=$2 label=$3
    assert_eq "$(jq -r '.services["build-svc-bff"].build.args.APP_PORT' "$file")" "$expected" \
        "$label: build-svc-bff build arg APP_PORT=$expected"
    assert_eq "$(jq -r '.services["svc-orchestrator"].environment.API_PORT' "$file")" "$expected" \
        "$label: orchestrator API_PORT=$expected"
    assert_eq "$(jq -r '.services["svc-orchestrator"].environment.SETUP_API_PORT' "$file")" "$expected" \
        "$label: orchestrator SETUP_API_PORT=$expected"
    assert_eq "$(jq -r '.services["svc-orchestrator"].environment.SETUP_API_URL' "$file")" \
        "http://svc-bff:$expected" "$label: orchestrator SETUP_API_URL uses svc-bff:$expected"
    local setup_url
    setup_url=$(jq -r '.services["setup-prod"].environment.SETUP_API_URL' "$file")
    assert_eq "$(url_port "$setup_url")" "$expected" \
        "$label: setup SETUP_API_URL port=$expected"
    assert_eq "$setup_url" "http://svc-bff:$expected" \
        "$label: setup SETUP_API_URL uses svc-bff:$expected"
}
if [ -s "$PROD_NOENV_JSON" ]; then
    check_prod_ports "$PROD_NOENV_JSON" 3005 'prod no-env'
fi
if [ -s "$PROD_EXAMPLE_JSON" ]; then
    check_prod_ports "$PROD_EXAMPLE_JSON" 3005 'prod .env.prod.example'
fi

PROD_3009_JSON="$WORK/prod-3009.json"
if ! render "$ENV_PROD_EXAMPLE" "$PROD" API_PORT=3009 > "$PROD_3009_JSON"; then
    bad 'prod compose render with API_PORT=3009 failed'
else
    ok 'prod: API_PORT=3009 render succeeds'
    check_prod_ports "$PROD_3009_JSON" 3009 'prod API_PORT=3009'
fi

for envfile in "$ENV_EXAMPLE" "$ENV_PROD_EXAMPLE"; do
    name=$(basename "$envfile")
    if grep -Eq '^API_PORT=3005$' "$envfile"; then
        ok "$name: API_PORT=3005"
    else
        bad "$name: missing API_PORT=3005"
    fi
    if grep -q 'API_PORT=3001' "$envfile"; then
        bad "$name: still contains stale API_PORT=3001"
    else
        ok "$name: no stale API_PORT=3001"
    fi
done

# Dockerfile prod must stay tied to APP_PORT: ARG -> ENV -> EXPOSE, with the
# compiled binary healthcheck in every runner stage.
DOCKERFILE_ABS="$ROOT/$DOCKERFILE_PROD"
if grep -q '^ARG APP_PORT$' "$DOCKERFILE_ABS"; then
    ok 'Dockerfile.api.prod: declares ARG APP_PORT'
else
    bad 'Dockerfile.api.prod: missing ARG APP_PORT'
fi
if [ "$(grep -c '^    APP_PORT=\${APP_PORT}' "$DOCKERFILE_ABS")" -eq 3 ]; then
    ok 'Dockerfile.api.prod: all 3 runner ENV blocks set APP_PORT=${APP_PORT}'
else
    bad 'Dockerfile.api.prod: runner ENV APP_PORT=${APP_PORT} count is not 3'
fi
if [ "$(grep -c '^EXPOSE \${APP_PORT}$' "$DOCKERFILE_ABS")" -eq 3 ]; then
    ok 'Dockerfile.api.prod: all 3 runner stages EXPOSE ${APP_PORT}'
else
    bad 'Dockerfile.api.prod: EXPOSE ${APP_PORT} count is not 3'
fi
if [ "$(grep -c '^HEALTHCHECK ' "$DOCKERFILE_ABS")" -eq 3 ] &&
    [ "$(grep -c 'CMD \["/app/bin/app", "--healthcheck"\]' "$DOCKERFILE_ABS")" -eq 3 ]; then
    ok 'Dockerfile.api.prod: all 3 runner stages healthcheck the binary (uses APP_PORT env)'
else
    bad 'Dockerfile.api.prod: expected 3 binary --healthcheck HEALTHCHECK blocks'
fi
if grep -Eq '^EXPOSE (3001|3005)$' "$DOCKERFILE_ABS"; then
    bad 'Dockerfile.api.prod: hardcoded EXPOSE port instead of ${APP_PORT}'
else
    ok 'Dockerfile.api.prod: no hardcoded EXPOSE port'
fi

# ── 4. DEV DASHBOARD: production standalone mode, no HMR (DL-059) ──────────
assert_eq "$(jq -r '.services["dashboard-dev"].restart' "$DEV_JSON")" on-failure \
    'dashboard-dev: restart=on-failure'
assert_eq "$(jq -r '.services["dashboard-dev"].environment.NODE_ENV' "$DEV_JSON")" production \
    'dashboard-dev: NODE_ENV=production'
assert_eq "$(jq -r '.services["dashboard-dev"].environment.HOSTNAME' "$DEV_JSON")" 0.0.0.0 \
    'dashboard-dev: HOSTNAME=0.0.0.0'
assert_eq "$(jq -r '.services["dashboard-dev"].environment.PORT' "$DEV_JSON")" 3100 \
    'dashboard-dev: PORT=3100 (DASHBOARD_PORT default)'
dashboard_command=$(jq -r '.services["dashboard-dev"].command | join(" ")' "$DEV_JSON")
if printf '%s' "$dashboard_command" | grep -Fq '.next/standalone/apps/dashboard/server.js'; then
    ok 'dashboard-dev: command runs standalone server.js'
else
    bad 'dashboard-dev: command does not run .next/standalone/apps/dashboard/server.js'
fi
if printf '%s' "$dashboard_command" | grep -Fq 'next build' &&
    printf '%s' "$dashboard_command" | grep -Fq 'run-declarative-routing.ts build'; then
    ok 'dashboard-dev: command runs declarative routing + next build'
else
    bad 'dashboard-dev: command is missing declarative routing or next build'
fi
if printf '%s' "$dashboard_command" | grep -Fq 'next start'; then
    bad 'dashboard-dev: command still uses `next start`'
else
    ok 'dashboard-dev: command does not use `next start`'
fi
if printf '%s' "$dashboard_command" | grep -Fq '.next/static' &&
    printf '%s' "$dashboard_command" | grep -Fq 'public'; then
    ok 'dashboard-dev: command copies static/public into standalone layout'
else
    bad 'dashboard-dev: command does not mirror static/public standalone copy'
fi

restart_includes=$(jq -r '
    .services["dashboard-dev"].develop.watch[]
    | select(.action == "restart")
    | .include[]
' "$DEV_JSON")
restart_count=0
while IFS= read -r inc; do
    [ -n "$inc" ] || continue
    restart_count=$((restart_count + 1))
    if [ -f "$ROOT/$inc" ]; then
        ok "dashboard-dev watch restart include exists: $inc"
    else
        bad "dashboard-dev watch restart include missing: $inc"
    fi
done <<< "$restart_includes"
if [ "$restart_count" -gt 0 ]; then
    ok "dashboard-dev: restart watch has $restart_count existing include paths"
else
    bad 'dashboard-dev: restart watch has no include paths'
fi
if printf '%s\n' "$restart_includes" | grep -Fq 'infra/docker/compose/docker-compose.dev.yml'; then
    ok 'dashboard-dev: watch restart includes docker-compose.dev.yml'
else
    bad 'dashboard-dev: watch restart does not include docker-compose.dev.yml'
fi

for cfg in "$DASH_CFG" "$SETUP_DEV_CFG"; do
    if grep -q 'docker-compose.dashboard.dev.yml' "$ROOT/$cfg"; then
        bad "$cfg: still references nonexistent docker-compose.dashboard.dev.yml"
    else
        ok "$cfg: no dead docker-compose.dashboard.dev.yml watch include"
    fi
done
if grep -Eq 'NEXT_ALLOWED_DEV_ORIGINS|WATCHPACK_POLLING|CHOKIDAR_USEPOLLING|next start' "$ROOT/$DASH_CFG"; then
    bad 'dashboard-dev config: stale HMR/dev-server env or `next start` remains'
else
    ok 'dashboard-dev config: no stale HMR/dev-server env or `next start`'
fi

# ── 5. WATCH HYGIENE: initial_sync false + generated-path ignores (DL-044) ─
for file in "$API_BASE_CFG" "$DEV"; do
    abs="$ROOT/$file"
    if grep -q 'initial_sync: true' "$abs"; then
        bad "$file: still has initial_sync: true (reload storm on watch start)"
    else
        ok "$file: no initial_sync: true"
    fi
    if grep -q 'initial_sync: false' "$abs"; then
        ok "$file: uses initial_sync: false"
    else
        bad "$file: missing initial_sync: false"
    fi
    missing=''
    for pat in '**/dist/**' '**/build/**' '**/.turbo/**' '**/*.tsbuildinfo' \
        '**/dep-output/**' '**/coverage/**' '**/.next/**' '**/*.log'; do
        if ! grep -Fq -- "$pat" "$abs"; then
            missing="$missing $pat"
        fi
    done
    if [ -z "$missing" ]; then
        ok "$file: ignores generated/dependency output paths"
    else
        bad "$file: missing watch ignores:$missing"
    fi
done

# Setup prod config uses the same canonical SETUP_API_URL derivation as the
# orchestrator (the rendered setup-prod assertion above exercises it).
if grep -Fq 'SETUP_API_URL: ${SETUP_API_URL:-http://svc-bff:${SETUP_API_PORT:-${API_PORT:-3005}}}' \
    "$ROOT/$SETUP_PROD_CFG"; then
    ok 'setup prod config: SETUP_API_URL derives from SETUP_API_PORT/API_PORT 3005'
else
    bad 'setup prod config: SETUP_API_URL no longer matches canonical prod derivation'
fi

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
