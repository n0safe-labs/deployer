#!/usr/bin/env bash
# Static guard for DL-024 / DL-120 Postgres dev-only trust:
# the dev global DB stays unpublished with explicit initdb auth args and its
# own volume, while the production compose never inherits the dev DB config.
# No Docker daemon or destructive Docker command is used.
#
#   bash scripts/__tests__/compose-postgres-security.test.sh
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
GLOBAL_DB="${ROOT}/infra/docker/compose/common/database/global/docker-compose.config.yml"
DEV_SERVICES="${ROOT}/infra/docker/compose/docker-compose.services.dev.yml"
PROD="${ROOT}/infra/docker/compose/docker-compose.prod.yml"
PROD_SPEC="${ROOT}/packages/config/env/src/production-secrets.spec.ts"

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

# Non-comment lines only, so runbook-style comments cannot satisfy/fail checks.
uncommented() {
    grep -vE '^[[:space:]]*#' "$1" || true
}

assert_file() {
    if [ -r "$1" ]; then
        ok "$2"
    else
        bad "$2 (missing: ${1#"$ROOT"/})"
    fi
}

assert_file "$GLOBAL_DB" 'dev global DB compose file is readable'
assert_file "$DEV_SERVICES" 'dev services compose file is readable'
assert_file "$PROD" 'prod compose file is readable'

# ── 1. DEV GLOBAL DB: no published host port, explicit auth, own volume ────
global_block=$(service_block "$GLOBAL_DB" global-db)
if [ -n "$global_block" ]; then
    ok 'dev global-db: service block found'
else
    bad 'dev global-db: service block not found'
fi

if printf '%s\n' "$global_block" | grep -Eq '^[[:space:]]+ports:[[:space:]]*($|\[)'; then
    bad 'dev global-db: publishes a host port'
else
    ok 'dev global-db: no published host port'
fi
if printf '%s\n' "$global_block" | grep -Eq '^[[:space:]]+network_mode:[[:space:]]*host'; then
    bad 'dev global-db: uses host network mode'
else
    ok 'dev global-db: not on host network mode'
fi

has 'dev global-db: host TCP auth is scram-sha-256' "$GLOBAL_DB" 'POSTGRES_INITDB_ARGS: "--auth-host=scram-sha-256 --auth-local=trust"'
if grep -Fq -- '--auth-local=trust' "$GLOBAL_DB" && grep -Fq -- '--auth-host=scram-sha-256' "$GLOBAL_DB"; then
    ok 'dev global-db: local trust is explicit and paired with host scram-sha-256'
else
    bad 'dev global-db: explicit host scram/local trust initdb args missing'
fi
has 'dev global-db: documents local trust is dev-only' "$GLOBAL_DB" 'Dev-only: local socket connections use trust'
has 'dev global-db: documents fresh-volume caveat' "$GLOBAL_DB" 'Applies only when initialising a FRESH volume'

has 'dev global-db: mounts its own expected volume' "$GLOBAL_DB" '- deployer_global_db_data:/var/lib/postgresql/data'
if [ "$(grep -Fc -- '- deployer_global_db_data:/var/lib/postgresql/data' "$GLOBAL_DB")" -eq 1 ]; then
    ok 'dev global-db: expected volume appears once'
else
    bad 'dev global-db: expected volume mount count changed'
fi
if uncommented "$DEV_SERVICES" | grep -Eq '^  deployer_global_db_data:[[:space:]]*$'; then
    ok 'dev services: declares deployer_global_db_data volume'
else
    bad 'dev services: deployer_global_db_data volume declaration missing'
fi
if uncommented "$GLOBAL_DB" | grep -Eq 'deployer_postgres_data:/var/lib/postgresql/data'; then
    bad 'dev global-db: mounts the swarm Postgres data volume'
else
    ok 'dev global-db: does not mount the swarm Postgres data volume'
fi

# ── 2. PRODUCTION COMPOSE NEVER INHERITS DEV GLOBAL DB / TRUST / PASSWORD ──
if uncommented "$PROD" | grep -Eq 'common/database/global|docker-compose\.services\.dev\.yml|docker-compose\.dev\.yml'; then
    bad 'prod compose: includes a dev database or dev compose file'
else
    ok 'prod compose: no dev database/dev compose include'
fi
if uncommented "$PROD" | grep -Eq '^[[:space:]]+global-db:[[:space:]]*$'; then
    bad 'prod compose: defines a global-db service'
else
    ok 'prod compose: no global-db service definition'
fi
for needle in 'POSTGRES_INITDB_ARGS' 'POSTGRES_PASSWORD' '--auth-local=trust' 'MANAGED_GLOBAL_DB_PASSWORD:-deployer'; do
    lacks "prod compose: no dev DB inheritance ($needle)" "$PROD" "$needle"
done

# ── 3. PRODUCTION ENV SECRET GUARD SPEC REFERENCES ─────────────────────────
if [ -r "$PROD_SPEC" ]; then
    if grep -Eq "NODE_ENV: 'production'" "$PROD_SPEC" &&
        grep -Fq 'MANAGED_DATABASE_PASSWORD' "$PROD_SPEC"; then
        ok 'production env secret guard spec exercises production + managed DB password'
    else
        bad 'production env secret guard spec lacks production/managed-DB coverage'
    fi
else
    bad 'production env secret guard spec not readable'
fi

# ── YAML syntax (optional, when ruby is available) ─────────────────────────
if command -v ruby >/dev/null 2>&1; then
    for file in "$GLOBAL_DB" "$PROD"; do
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
