#!/usr/bin/env bash
# R3.2 compose hygiene guard (DL-002/003/004/005/022/023/025/026/050/051/052/
# 054/056/057/058/060/100/117/121):
# - every YAML under infra/docker/compose parses (including the dormant API base);
# - shared x-logging anchor is present and all rendered dev/prod services use
#   bounded json-file rotation (10m x 5);
# - new healthchecks (dashboard-dev, doc-dev, otel-collector, traefik,
#   edge-connector) expose failure detail and images provide shell tools;
# - profile matrix is self-contained (api/dashboard/setup/services/all/doc);
# - relay compose env names/bind/restart/name/healthcheck are valid;
# - BFF TRUSTED_ORIGINS has no dead :3100 origins and dashboard publishes no port;
# - declared volumes are mounted or documented external contracts; dev/prod
#   Redis names are distinct; watch include paths exist; comment drift is gone.
#
# Uses docker compose config offline (no daemon/recreate required) and ruby for
# YAML parsing, matching the R3.2 validation command.
#
#   bash scripts/__tests__/compose-hygiene.test.sh
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
COMPOSE_DIR="$ROOT/infra/docker/compose"
DEV="infra/docker/compose/docker-compose.dev.yml"
SERVICES="infra/docker/compose/docker-compose.services.dev.yml"
PROD="infra/docker/compose/docker-compose.prod.yml"
RELAY="infra/docker/compose/docker-compose.relay.yml"
ENV_EXAMPLE="$ROOT/.env.example"
ENV_PROD_EXAMPLE="$ROOT/.env.prod.example"

for file in "$ROOT/$DEV" "$ROOT/$SERVICES" "$ROOT/$PROD" "$ROOT/$RELAY" "$ENV_EXAMPLE" "$ENV_PROD_EXAMPLE"; do
    if [ ! -f "$file" ]; then
        echo "FAIL missing file: ${file#"$ROOT"/}" >&2
        exit 1
    fi
done
for tool in docker jq ruby; do
    if ! command -v "$tool" >/dev/null 2>&1; then
        echo "FAIL $tool is required for compose hygiene checks" >&2
        exit 1
    fi
done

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
check() {
    local label=$1
    shift
    if "$@"; then ok "$label"; else bad "$label"; fi
}
assert_jq() {
    local file=$1 expr=$2 label=$3
    if jq -e "$expr" "$file" >/dev/null 2>&1; then
        ok "$label"
    else
        bad "$label"
    fi
}
assert_eq() {
    local actual=$1 expected=$2 label=$3
    if [ "$actual" = "$expected" ]; then
        ok "$label"
    else
        bad "$label (got '$actual', want '$expected')"
    fi
}
has_list() {
    printf '%s\n' "$1" | grep -qx -- "$2"
}

clean_env=(
    -u COMPOSE_PROFILES -u COMPOSE_PROJECT_NAME
    -u BFF_PORT -u API_PORT -u SETUP_API_PORT -u SETUP_API_URL
    -u SETUP_API_HOST -u DEPLOYER_SETUP_API_PORT
    -u DEPLOYER_SETUP_API_HOST -u DEPLOYER_WEB_TARGET
    -u DEPLOYER_API_URL -u DEPLOYER_WEB_PORT -u DASHBOARD_PORT
    -u NEXT_PUBLIC_APP_PORT -u NEXT_PUBLIC_API_URL -u NEXT_PUBLIC_APP_URL
    -u SETUP_CLAIM_TOKEN -u AUTH_SECRET -u ACTOR_CLAIM_SECRET
    -u AUTH_BASE_DOMAIN -u DEPLOYER_PREFIX -u DASHBOARD_TRUSTED_ORIGINS
    -u MANAGED_TRAEFIK_IMAGE -u NODE_AGENT_IMAGE -u TRAEFIK_CONFIG_VOLUME
    -u RELAY_PORT
)

render_json() {
    local envfile=$1 file=$2 out=$3
    shift 3
    (
        cd "$WORK/noenv"
        env "${clean_env[@]}" docker compose \
            --env-file "$envfile" -f "$ROOT/$file" "$@" config --format json
    ) >"$out"
}

render_relay_json() {
    local out=$1
    (
        cd "$WORK/noenv"
        env "${clean_env[@]}" docker compose \
            -f "$ROOT/$RELAY" --profile relay config --format json
    ) >"$out"
}

# ── 1. YAML parse (all .yml/.yaml under infra/docker/compose) ──────────────
yaml_files=()
while IFS= read -r f; do yaml_files+=("$f"); done < <(
    find "$COMPOSE_DIR" \( -name '*.yml' -o -name '*.yaml' \) -type f | sort
)
if ruby -ryaml -e '
ARGV.each { |f| YAML.load_file(f) }
' "${yaml_files[@]}" >/dev/null 2>"$WORK/yaml.err"; then
    ok "YAML parse: all ${#yaml_files[@]} compose yml/yaml files (including common/api/docker-compose.config.yml)"
else
    bad "YAML parse failed: $(tr '\n' ' ' <"$WORK/yaml.err" | head -c 300)"
fi
if grep -q '^      TRAEFIK_CONFIG_VOLUME: \${TRAEFIK_CONFIG_VOLUME:-deployer-traefik-config}' \
    "$COMPOSE_DIR/common/api/docker-compose.config.yml"; then
    ok 'dormant api config: TRAEFIK_CONFIG_VOLUME indentation fixed'
else
    bad 'dormant api config: TRAEFIK_CONFIG_VOLUME indentation still malformed'
fi

# ── 2. Shared x-logging anchor + rendered rotation on every service ────────
for f in "${yaml_files[@]}"; do
    case "$f" in
        *.yaml) continue ;;
    esac
    if grep -q '^services:' "$f"; then
        rel=${f#"$ROOT"/}
        if grep -q '^x-logging: &logging$' "$f" &&
            grep -q '[[:space:]]logging: \*logging$' "$f"; then
            ok "x-logging anchor + use: $rel"
        else
            bad "x-logging anchor/use missing: $rel"
        fi
    fi
done

DEV_JSON="$WORK/dev.json"
PROD_JSON="$WORK/prod.json"
RELAY_JSON="$WORK/relay.json"
if render_json "$ENV_EXAMPLE" "$DEV" "$DEV_JSON"; then
    ok 'dev compose renders (all profile)'
else
    bad 'dev compose render failed'
fi
if render_json "$ENV_PROD_EXAMPLE" "$PROD" "$PROD_JSON" --profile all; then
    ok 'prod compose renders (all profile)'
else
    bad 'prod compose render failed'
fi
if render_relay_json "$RELAY_JSON"; then
    ok 'relay compose renders (relay profile)'
else
    bad 'relay compose render failed'
fi

assert_jq "$DEV_JSON" '
    [.services[] | select(.logging == null
        or .logging.driver != "json-file"
        or (.logging.options["max-size"] // "") != "10m"
        or (.logging.options["max-file"] // "") != "5")]
    | length == 0
' 'dev: every service has x-logging json-file 10m x 5'
assert_jq "$PROD_JSON" '
    [.services[] | select(.logging == null
        or .logging.driver != "json-file"
        or (.logging.options["max-size"] // "") != "10m"
        or (.logging.options["max-file"] // "") != "5")]
    | length == 0
' 'prod: every service has x-logging json-file 10m x 5'
assert_jq "$RELAY_JSON" '
    .services.relay.logging.driver == "json-file"
    and .services.relay.logging.options["max-size"] == "10m"
    and .services.relay.logging.options["max-file"] == "5"
' 'relay: bounded json-file logging'

# ── 3. Healthchecks (five previously-missing services + R2.2 failure detail) ─
assert_jq "$DEV_JSON" '
    (.services["dashboard-dev"].healthcheck.test | tostring)
    | contains("healthcheck dashboard /health failed")
' 'dashboard-dev: healthcheck prints failure detail'
assert_jq "$DEV_JSON" '
    (.services["doc-dev"].healthcheck.test | tostring)
    | contains("healthcheck doc / failed")
' 'doc-dev: healthcheck prints failure detail'
assert_jq "$DEV_JSON" '
    (.services["otel-collector"].healthcheck.test | tostring)
    | contains("healthcheck otel-collector / failed")
' 'otel-collector: healthcheck prints failure detail'
assert_jq "$DEV_JSON" '
    (.services.traefik.healthcheck.test | tostring)
    | contains("traefik") and contains("healthcheck") and contains("--ping")
' 'traefik: healthcheck uses traefik healthcheck --ping'
assert_jq "$DEV_JSON" '
    (.services["edge-connector"].healthcheck.test | tostring)
    | contains("/connector.sh") and contains("--healthcheck")
' 'edge-connector: spec-aware connector healthcheck'
assert_jq "$DEV_JSON" '
    (.services.bff.healthcheck.test | tostring) | contains("healthcheck /health/ready failed")
' 'R2.2 preserved: bff healthcheck failure output'
assert_jq "$DEV_JSON" '
    (.services["setup-dev"].healthcheck.test | tostring) | contains("healthcheck /setup/health failed")
' 'R2.2 preserved: setup-dev healthcheck failure output'
assert_jq "$DEV_JSON" '
    (.services["otel-collector"].build.dockerfile_inline | tostring | contains("FROM alpine"))
' 'otel-collector: Alpine shell/wget wrapper for healthcheck'
assert_jq "$DEV_JSON" '
    (.services["otel-collector"].volumes | map(.source) | map(tostring) | join(" ") | contains("otel-collector.yaml"))
' 'otel-collector: config mounted for health_check extension'
if grep -q 'health_check:' "$COMPOSE_DIR/common/observability/otel-collector.yaml" &&
    grep -q 'endpoint: 127.0.0.1:13133' "$COMPOSE_DIR/common/observability/otel-collector.yaml"; then
    ok 'otel-collector: health_check extension on loopback 13133'
else
    bad 'otel-collector: health_check extension missing'
fi
if grep -Eq 'apk add.* curl wget' "$ROOT/infra/docker/builder/Dockerfile.base"; then
    ok 'dev app images: curl/wget available for dashboard/doc healthchecks'
else
    bad 'dev app images: missing curl/wget in shared dev base'
fi
if grep -q 'FROM alpine:3.20' "$SERVICES"; then
    ok 'edge-connector: Alpine image provides /bin/sh for connector healthcheck'
else
    bad 'edge-connector: Alpine base missing (no shell for healthcheck)'
fi

# ── 4. Profile matrix self-contained ───────────────────────────────────────
for profile in all services api dashboard setup doc; do
    if (cd "$WORK/noenv" && env "${clean_env[@]}" docker compose \
        --env-file "$ENV_EXAMPLE" -f "$ROOT/$DEV" --profile "$profile" \
        config --services) >"$WORK/profile-$profile.raw" 2>"$WORK/profile-$profile.err"; then
        sort -u "$WORK/profile-$profile.raw" >"$WORK/profile-$profile.services"
        ok "profile $profile: compose config valid"
    else
        : >"$WORK/profile-$profile.services"
        bad "profile $profile: compose config invalid: $(tr '\n' ' ' <"$WORK/profile-$profile.err" | head -c 240)"
    fi
done

ALL_SERVICES=$(cat "$WORK/profile-all.services")
SERVICES_SET=$(cat "$WORK/profile-services.services")
API_SERVICES=$(cat "$WORK/profile-api.services")
DASH_SERVICES=$(cat "$WORK/profile-dashboard.services")
SETUP_SERVICES=$(cat "$WORK/profile-setup.services")
DOC_SERVICES=$(cat "$WORK/profile-doc.services")

require_profile_services() {
    local label=$1 list=$2
    shift 2
    local missing=''
    local svc
    for svc in "$@"; do
        if ! has_list "$list" "$svc"; then missing="$missing $svc"; fi
    done
    if [ -z "$missing" ]; then
        ok "$label: required services present"
    else
        bad "$label: missing services:$missing"
    fi
}
require_profile_services 'all' "$ALL_SERVICES" bff dashboard-dev setup-dev doc-dev svc-orchestrator svc-health svc-identity svc-project svc-runtime svc-fleet svc-agent svc-jobs svc-execution-worker svc-delivery-worker svc-maintenance-worker svc-reconciliation-worker edge-connector scanner-runner-image build-svc-node-agent global-db redis dependency-builder traefik node-agent drizzle-gateway otel-collector tempo
require_profile_services 'services' "$SERVICES_SET" bff dashboard-dev setup-dev doc-dev svc-runtime svc-execution-worker
require_profile_services 'dashboard' "$DASH_SERVICES" bff dashboard-dev setup-dev svc-orchestrator svc-health svc-identity svc-project svc-runtime svc-fleet svc-agent svc-jobs svc-execution-worker svc-delivery-worker svc-maintenance-worker svc-reconciliation-worker edge-connector scanner-runner-image build-svc-node-agent global-db redis dependency-builder traefik node-agent drizzle-gateway otel-collector tempo
require_profile_services 'api' "$API_SERVICES" bff setup-dev svc-orchestrator svc-health svc-identity svc-project svc-runtime svc-fleet svc-agent svc-jobs svc-execution-worker svc-delivery-worker svc-maintenance-worker svc-reconciliation-worker edge-connector scanner-runner-image build-svc-node-agent global-db redis dependency-builder traefik node-agent drizzle-gateway otel-collector tempo
require_profile_services 'setup' "$SETUP_SERVICES" setup-dev bff svc-orchestrator svc-health svc-identity svc-project svc-runtime svc-fleet svc-agent svc-jobs svc-execution-worker svc-delivery-worker svc-maintenance-worker svc-reconciliation-worker edge-connector scanner-runner-image build-svc-node-agent global-db redis dependency-builder traefik node-agent drizzle-gateway otel-collector tempo
require_profile_services 'doc' "$DOC_SERVICES" doc-dev dependency-builder
for forbidden in dashboard-dev doc-dev; do
    if has_list "$API_SERVICES" "$forbidden"; then
        bad "api profile: unexpected $forbidden"
    else
        ok "api profile: excludes $forbidden"
    fi
done
if has_list "$DASH_SERVICES" doc-dev; then
    bad 'dashboard profile: unexpected doc-dev'
else
    ok 'dashboard profile: excludes doc-dev'
fi
if has_list "$SETUP_SERVICES" dashboard-dev; then
    bad 'setup profile: unexpected dashboard-dev'
else
    ok 'setup profile: excludes dashboard-dev'
fi
if has_list "$DOC_SERVICES" bff; then
    bad 'doc profile: unexpected bff'
else
    ok 'doc profile: excludes bff'
fi

# ── 5. Relay compose wiring ────────────────────────────────────────────────
assert_jq "$RELAY_JSON" '
    .name == "nextjs-nestjs-relay"
    and .services.relay.restart == "unless-stopped"
    and .services.relay.environment.RELAY_MODE == "local"
    and .services.relay.environment.RELAY_HOST == "0.0.0.0"
    and .services.relay.environment.RELAY_PORT == "3021"
    and (.services.relay.environment.RELAY_UI_URL_TEMPLATE | tostring | contains("{sessionId}"))
    and .services.relay.environment.RELAY_SESSION_MAX_TTL_MS == "3600000"
    and (.services.relay.environment | has("RELAY_UI_BASE_URL") | not)
    and (.services.relay.environment | has("RELAY_SESSION_TTL_MS") | not)
    and any(.services.relay.ports[]; .host_ip == "127.0.0.1" and .target == 3021 and .published == "3021")
' 'relay: project name, restart, loopback publish, bind 0.0.0.0, real env names'
assert_jq "$RELAY_JSON" '
    (.services.relay.healthcheck.test | tostring)
    | contains("/app/bin/relay") and contains("--healthcheck")
' 'relay: liveness healthcheck uses compiled binary'

# ── 6. BFF TRUSTED_ORIGINS + dashboard port ────────────────────────────────
assert_jq "$DEV_JSON" '
    .services.bff.environment.TRUSTED_ORIGINS == "http://web.deployer.localhost"
' 'bff: TRUSTED_ORIGINS default is only the Traefik web origin'
assert_jq "$DEV_JSON" '
    (.services["dashboard-dev"].ports // [] | length) == 0
' 'dashboard-dev: publishes no host port'
if grep -Eq 'TRUSTED_ORIGINS:.*(localhost:\$\{DASHBOARD_PORT|127\.0\.0\.1:\$\{DASHBOARD_PORT)' "$ROOT/$DEV"; then
    bad 'bff: dead localhost:3100 TRUSTED_ORIGINS default remains'
else
    ok 'bff: no dead localhost:3100/127.0.0.1:3100 origin default'
fi

# ── 7. Volumes: source declarations vs rendered mounts + Redis separation ──
if ruby -ryaml -rjson -e '
def load_with_includes(file, seen = [])
  return [] if seen.include?(file) || !File.file?(file)
  seen << file
  doc = YAML.safe_load(File.read(file), aliases: true) || {}
  files = [doc]
  (doc["include"] || []).each do |inc|
    files.concat(load_with_includes(File.expand_path(inc["path"], File.dirname(file)), seen))
  end
  files
end
def bad_volumes(root, compose_file, rendered_json, allow)
  declared = load_with_includes(File.join(root, compose_file))
    .flat_map { |d| (d["volumes"] || {}).keys }.uniq.sort
  rendered = JSON.parse(File.read(rendered_json))
  mounted = (rendered["services"] || {}).values.flat_map { |s| (s["volumes"] || []).map { |v| v["source"] } }.compact.uniq
  (declared - mounted).reject { |n| allow.any? { |rx| rx.match?(n) } }
end
u = bad_volumes(ARGV[0], "infra/docker/compose/docker-compose.dev.yml", ARGV[1], [/^deployer_scanner_cache$/])
u += bad_volumes(ARGV[0], "infra/docker/compose/docker-compose.prod.yml", ARGV[2], [/^redis_data_prod$/, /^api_uploads_prod$/, /^deployer-node-secrets(-|$)/])
abort(u.join(", ")) unless u.empty?
' "$ROOT" "$DEV_JSON" "$PROD_JSON" 2>"$WORK/vol.err"; then
    ok 'volumes: no unexplained declared-unmounted volumes (dev/prod)'
else
    bad "volumes: undeclared-unmounted volumes: $(cat "$WORK/vol.err")"
fi

DEV_REDIS=$(jq -r '.volumes.redis_data_dev.name // "<missing>"' "$DEV_JSON")
PROD_REDIS=$(ruby -ryaml -e '
d = YAML.safe_load(File.read(ARGV[0]), aliases: true)
v = (d["volumes"] || {})["redis_data_prod"] || {}
puts v["name"] || "<missing>"
' "$ROOT/$PROD" 2>/dev/null || echo '<error>')
if [ "$DEV_REDIS" != "<missing>" ] && [ "$PROD_REDIS" != "<missing>" ] && [ "$DEV_REDIS" != "$PROD_REDIS" ]; then
    ok "volumes: dev/prod Redis names are distinct ($DEV_REDIS vs $PROD_REDIS)"
else
    bad "volumes: dev/prod Redis names collide or missing ($DEV_REDIS vs $PROD_REDIS)"
fi
if printf '%s\n' "$DEV_REDIS" | grep -q -- '-redis-data-dev$' &&
    [ "$PROD_REDIS" = 'deployer-redis-data' ]; then
    ok 'volumes: Redis dev suffix -redis-data-dev and prod swarm contract deployer-redis-data'
else
    bad "volumes: Redis expected names not found (dev=$DEV_REDIS prod=$PROD_REDIS)"
fi
for removed in dep_builder_turbo_cache_dev web_next_cache_dev web_instance_token_dev api_db_data_prod bun_cache_prod turbo_cache_prod doc_next_cache_prod; do
    if grep -Rqs "^  ${removed}:" "$COMPOSE_DIR"; then
        bad "volumes: stale declaration $removed still present"
    else
        ok "volumes: stale declaration $removed removed"
    fi
done

# ── 8. Watch includes + dead path drift ────────────────────────────────────
if jq -r '
    .services[] | .develop.watch[]? | .include[]? // empty
' "$DEV_JSON" | sort -u >"$WORK/watch-includes"; then
    missing_watch=''
    while IFS= read -r inc; do
        [ -n "$inc" ] || continue
        case "$inc" in
            *'*'* | *'?'* | *'['*) continue ;;
        esac
        if [ ! -e "$ROOT/$inc" ]; then missing_watch="$missing_watch $inc"; fi
    done <"$WORK/watch-includes"
    if [ -z "$missing_watch" ]; then
        ok 'watch includes: every concrete include path exists'
    else
        bad "watch includes: missing paths:$missing_watch"
    fi
else
    bad 'watch includes: failed to extract rendered watch includes'
fi
if grep -Rqs 'docker-compose\.dashboard\.dev\.yml' "$COMPOSE_DIR"; then
    bad 'watch path: nonexistent docker-compose.dashboard.dev.yml still referenced'
else
    ok 'watch path: no docker-compose.dashboard.dev.yml reference remains'
fi

# ── 9. Comment/alias drift guards ──────────────────────────────────────────
setup_alias_count=$(awk '
    /^  setup-dev:/ { in_svc = 1; next }
    in_svc && /^  [^[:space:]]/ { in_svc = 0 }
    in_svc && /^          - setup[[:space:]]*$/ { c++ }
    END { print c + 0 }
' "$ROOT/$DEV")
assert_eq "$setup_alias_count" 2 'setup-dev: one setup alias per network (no duplicate aliases)'
assert_eq "$(grep -c '^#   COMPOSE_PROFILES=doc' "$ROOT/$PROD")" 1 'prod: single doc profile comment'
if grep -q '^#   COMPOSE_PROFILES=api' "$ROOT/$PROD" &&
    grep -q '^#   COMPOSE_PROFILES=dashboard' "$ROOT/$DEV"; then
    ok 'profiles: comments document the matrix'
else
    bad 'profiles: matrix comment missing or contradictory'
fi
if grep -q 'MANAGED_GLOBAL_DB_HOST=compose-global-db' "$ROOT/$SERVICES"; then
    ok 'global-db comment matches compose-global-db env contract'
else
    bad 'global-db comment still disagrees with compose-global-db default'
fi
if grep -q 'Auxiliary' "$ROOT/infra/docker/compose/common/traefik/docker-compose.config.yml" &&
    grep -q 'ingress port' "$ROOT/infra/docker/compose/common/traefik/docker-compose.config.yml"; then
    ok 'traefik port comment matches auxiliary loopback publishes'
else
    bad 'traefik port comment drift remains'
fi
if grep -Eq 'web-dev|monolith|common/\{api,web' "$ROOT/infra/docker/compose/common/api/docker-compose.config.services.yml" "$ROOT/infra/docker/compose/common/api/docker-compose.config.yml"; then
    bad 'common/api comments still contain stale web-dev/monolith/web refs'
else
    ok 'common/api comments carry no stale web-dev/monolith/web refs'
fi

# ── 10. Traefik version decision recorded ──────────────────────────────────
if [ -f "$ROOT/docs/runbooks/dev-stack.md" ] &&
    grep -q 'Traefik version decision' "$ROOT/docs/runbooks/dev-stack.md" &&
    grep -q '3.8.3' "$ROOT/docs/runbooks/dev-stack.md"; then
    ok 'Traefik version decision documented with 3.8.3/CVE review'
else
    bad 'Traefik version decision documentation missing'
fi

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
