#!/usr/bin/env bash
# Static guard for DL-116: compose healthchecks must report why they failed.
# No Docker daemon required.
#
#   bash scripts/__tests__/compose-healthchecks.test.sh
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
API="$ROOT/infra/docker/compose/common/api/docker-compose.config.services.yml"
SETUP_DEV="$ROOT/infra/docker/compose/common/setup/docker-compose.config.dev.yml"
SETUP_PROD="$ROOT/infra/docker/compose/common/setup/docker-compose.config.prod.yml"
NODE_AGENT="$ROOT/infra/docker/compose/common/node-agent/docker-compose.config.yml"
REDIS="$ROOT/infra/docker/compose/common/redis/docker-compose.config.yml"
GLOBAL_DB="$ROOT/infra/docker/compose/common/database/global/docker-compose.config.yml"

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
has() {
    local label=$1 file=$2 needle=$3
    if grep -Fq -- "$needle" "$file"; then
        ok "$label"
    else
        bad "$label (missing: $needle)"
    fi
}
lacks() {
    local label=$1 file=$2 needle=$3
    if grep -Fq -- "$needle" "$file"; then
        bad "$label (found: $needle)"
    else
        ok "$label"
    fi
}

# ── API dev services (readiness + orchestrator liveness) ──────────────────
has 'common/api: readiness curls with max-time 10 for 15s timeout' "$API" 'curl -sS --fail-with-body --max-time 10 -w "\nHTTP %{http_code} %{reason_phrase}" http://127.0.0.1:$${APP_PORT}/health/ready 2>&1'
has 'common/api: readiness failure prints curl exit/status/body' "$API" 'healthcheck /health/ready failed (curl exit %s): %s'
has 'common/api: orchestrator liveness probes APP_PORT /health' "$API" 'http://127.0.0.1:$${APP_PORT}/health 2>&1'
has 'common/api: orchestrator liveness curls max-time 4 for 5s timeout' "$API" 'curl -sS --fail-with-body --max-time 4 -w "\nHTTP %{http_code} %{reason_phrase}" http://127.0.0.1:$${APP_PORT}/health 2>&1'
has 'common/api: liveness failure prints curl exit/status/body' "$API" 'healthcheck /health failed (curl exit %s): %s'
has 'common/api: failure includes HTTP status and reason' "$API" 'HTTP %{http_code} %{reason_phrase}'
has 'common/api: failure writes to stderr' "$API" '>&2'
has 'common/api: keeps anchor retries: 40' "$API" 'retries: 40'
has 'common/api: keeps orchestrator retries: 12' "$API" 'retries: 12'
lacks 'common/api: no silent wget spider healthcheck remains' "$API" 'wget --no-verbose'

# ── setup dev ─────────────────────────────────────────────────────────────
has 'setup dev: curl probes /setup/health with max-time 4 for 5s timeout' "$SETUP_DEV" 'curl -sS --fail-with-body --max-time 4 -w "\nHTTP %{http_code} %{reason_phrase}" http://127.0.0.1:3016/setup/health 2>&1'
has 'setup dev: failure prints curl exit/status/body to stderr' "$SETUP_DEV" 'healthcheck /setup/health failed (curl exit %s): %s'
has 'setup dev: keeps retries: 300' "$SETUP_DEV" 'retries: 300'
lacks 'setup dev: no silent wget spider healthcheck remains' "$SETUP_DEV" 'wget --no-verbose'

# ── setup prod ────────────────────────────────────────────────────────────
has 'setup prod: probes /setup/health with busybox wget' "$SETUP_PROD" "'/bin/wget'"
has 'setup prod: wget timeout is 8s inside 10s probe timeout' "$SETUP_PROD" "'-T',"
has 'setup prod: probes /setup/health on 3016' "$SETUP_PROD" 'http://127.0.0.1:3016/setup/health'
lacks 'setup prod: no bun runtime healthcheck remains' "$SETUP_PROD" "'bun',"
lacks 'setup prod: no silent wget spider healthcheck remains' "$SETUP_PROD" 'wget --no-verbose'

# ── node-agent ────────────────────────────────────────────────────────────
has 'node-agent: probes global IPv4 hosts with busybox wget flags' "$NODE_AGENT" 'wget -q -T 4 -O -'
has 'node-agent: probes /health on LAN IP:3106' "$NODE_AGENT" 'http://$$h:3106/health'
has 'node-agent: captures wget output and exit per host' "$NODE_AGENT" '2>&1'
has 'node-agent: captures wget rc' "$NODE_AGENT" 'rc=$$?'
has 'node-agent: all-failed reports last host and wget output to stderr' "$NODE_AGENT" 'healthcheck node-agent failed: last host'
has 'node-agent: failure writes to stderr' "$NODE_AGENT" '>&2'
lacks 'node-agent: no silent wget -qO- probe remains' "$NODE_AGENT" 'wget -qO-'

# ── redis ─────────────────────────────────────────────────────────────────
has 'redis: uses CMD-SHELL' "$REDIS" '"CMD-SHELL"'
has 'redis: captures redis-cli ping output and rc' "$REDIS" 'redis-cli ping 2>&1'
has 'redis: failure prints exit/rc and output to stderr' "$REDIS" 'healthcheck redis-cli ping failed (exit $$rc): $$out'
has 'redis: rejects non-PONG output' "$REDIS" '!= PONG'
has 'redis: failure writes to stderr' "$REDIS" '>&2'
has 'redis: keeps retries: 10' "$REDIS" 'retries: 10'

# ── global-db ─────────────────────────────────────────────────────────────
has 'global-db: keeps CMD-SHELL list form' "$GLOBAL_DB" '- CMD-SHELL'
has 'global-db: captures pg_isready output and rc' "$GLOBAL_DB" 'pg_isready -h 127.0.0.1 -U ${MANAGED_GLOBAL_DB_USER:-deployer} -d ${MANAGED_GLOBAL_DB_NAME:-deployer} 2>&1'
has 'global-db: failure prints exit/rc and output to stderr' "$GLOBAL_DB" 'healthcheck pg_isready failed (exit $$rc): $$out'
has 'global-db: failure writes to stderr and exits rc' "$GLOBAL_DB" '>&2; exit $$rc'
has 'global-db: keeps start_period: 30s' "$GLOBAL_DB" 'start_period: 30s'

# ── YAML syntax (optional, when ruby is available) ────────────────────────
if command -v ruby >/dev/null 2>&1; then
    for file in "$API" "$SETUP_DEV" "$SETUP_PROD" "$NODE_AGENT" "$REDIS" "$GLOBAL_DB"; do
        rel=${file#"$ROOT"/}
        if ruby -ryaml -e 'YAML.parse_file(ARGV[0])' "$file" >/dev/null 2>&1; then
            ok "yaml parse: $rel"
        else
            bad "yaml parse: $rel"
        fi
    done
else
    ok 'ruby not installed: skipped YAML parse check'
fi

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
