#!/usr/bin/env bash
# R3.1 static security guard (DL-099, DL-102, DL-095):
# - dev Traefik: JSON access log, header+query drop, seven encoded-path flags
#   (all false) per web/private/public entrypoint, no credential header keeps;
# - observability: loopback-only host publishes, no host network, dual-network
#   aliases for collector+tempo, Tempo log_level error, binder warnings.
#
# Pure text checks: no Docker daemon, no destructive commands.
#
#   bash scripts/__tests__/compose-traefik-observability-security.test.sh
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
TRAEFIK="${ROOT}/infra/docker/compose/common/traefik/docker-compose.config.yml"
OBS="${ROOT}/infra/docker/compose/common/observability/docker-compose.config.yml"
OTEL_CFG="${ROOT}/infra/docker/compose/common/observability/otel-collector.yaml"
TEMPO_CFG="${ROOT}/infra/docker/compose/common/observability/tempo.yaml"
DOC="${ROOT}/docs/runbooks/logging.md"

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
need_file() {
    if [ -f "$1" ]; then
        ok "exists: ${1#"$ROOT"/}"
    else
        bad "missing file: ${1#"$ROOT"/}"
    fi
}
need_line() {
    local file=$1 needle=$2 label=$3
    if grep -Fq -- "$needle" "$file"; then
        ok "$label"
    else
        bad "$label (missing exact: $needle)"
    fi
}
forbid_regex() {
    local file=$1 pattern=$2 label=$3
    if grep -Ev '^[[:space:]]*#' "$file" | grep -Eq -- "$pattern"; then
        bad "$label (matched: $pattern)"
    else
        ok "$label"
    fi
}

service_block() {
    awk -v wanted="$2" '
        /^services:[[:space:]]*$/ { in_services = 1; next }
        in_services && /^[^[:space:]]/ { in_services = 0 }
        in_services && $0 ~ ("^  " wanted ":[[:space:]]*$") { in_block = 1; print; next }
        in_block && /^  [^[:space:]]/ { in_block = 0 }
        in_block { print }
    ' "$1"
}

for f in "$TRAEFIK" "$OBS" "$OTEL_CFG" "$TEMPO_CFG" "$DOC"; do
    need_file "$f"
done

# ── Dev Traefik access-log policy (DL-102) ─────────────────────────────────
need_line "$TRAEFIK" '--accesslog=true' 'traefik dev: accesslog enabled'
need_line "$TRAEFIK" '--accesslog.format=json' 'traefik dev: JSON accesslog'
need_line "$TRAEFIK" '--accesslog.fields.headers.defaultmode=drop' 'traefik dev: header defaultmode drop'
need_line "$TRAEFIK" '--accesslog.fields.queryparameters.defaultmode=drop' 'traefik dev: query defaultmode drop'
forbid_regex "$TRAEFIK" 'accesslog\.fields\.headers\.names\.(Authorization|Cookie|Set-Cookie|Referer|Location)=keep' 'traefik dev: no credential/URL header keep'
if grep -Ei 'accesslog\.fields\.headers\.names\.[^ ]*(authorization|cookie|token|api[-_]?key|secret|referer|location)[^ ]*=keep' "$TRAEFIK" | grep -Ev '^[[:space:]]*#' >/dev/null; then
    bad 'traefik dev: no auth/cookie/token keep (case-insensitive)'
else
    ok 'traefik dev: no auth/cookie/token keep (case-insensitive)'
fi

# ── Dev Traefik encoded-path reject-all (DL-099) ───────────────────────────
options=(allowencodedslash allowencodedbackslash allowencodednullcharacter allowencodedsemicolon allowencodedpercent allowencodedquestionmark allowencodedhash)
for entry in web private public; do
    for option in "${options[@]}"; do
        need_line "$TRAEFIK" "--entrypoints.${entry}.http.encodedcharacters.${option}=false" "traefik dev: ${entry}.${option}=false"
    done
done
forbid_regex "$TRAEFIK" 'encodedcharacters\.[a-z]+=true' 'traefik dev: no encoded character allowed'
# No encoded flags for an undeclared entrypoint.
if grep -E 'encodedcharacters\.' "$TRAEFIK" | grep -Ev -- '--entrypoints\.(web|private|public)\.http\.encodedcharacters\.' >/dev/null; then
    bad 'traefik dev: encoded flags only for web/private/public'
else
    ok 'traefik dev: encoded flags only for web/private/public'
fi
if [ "$(grep -cE -- '--entrypoints\.(web|private|public)\.http\.encodedcharacters\..*=false' "$TRAEFIK")" -eq 21 ]; then
    ok 'traefik dev: exactly 21 encoded flags (7 x 3 entrypoints)'
else
    bad 'traefik dev: expected exactly 21 encoded flags'
fi
# R2.4 JSON/stdout preserved; R3.2 owns rotation (no filepath/volume here).
forbid_regex "$TRAEFIK" 'accesslog\.filepath' 'traefik dev: no accesslog filepath (stdout only)'

# ── Observability exposure (DL-095) ────────────────────────────────────────
forbid_regex "$OBS" 'network_mode:[[:space:]]*host' 'observability: no host network'
for pair in "otel-collector:otel-collector" "tempo:tempo"; do
    svc=${pair%%:*}
    alias=${pair##*:}
    block=$(service_block "$OBS" "$svc")
    if [ -z "$block" ]; then
        bad "observability: $svc block missing"
        continue
    fi
    ok "observability: $svc block found"
    for net in deployer_platform app_network_dev; do
        if printf '%s\n' "$block" | awk -v net="$net" -v alias="$alias" '
            $0 ~ ("^      " net ":[[:space:]]*$") { in_net = 1; next }
            in_net && /^      [^[:space:]]/ { in_net = 0 }
            in_net && $0 ~ ("^          - " alias "[[:space:]]*$") { found = 1 }
            END { exit(found ? 0 : 1) }
        '; then
            ok "observability: $svc on $net with alias $alias"
        else
            bad "observability: $svc missing $net alias $alias"
        fi
    done
    # Every port published by the service must bind 127.0.0.1 and there must be at least one.
    port_check=$(printf '%s\n' "$block" | awk '
        /^    ports:[[:space:]]*$/ { in_ports = 1; next }
        in_ports && /^    [^[:space:]]/ { in_ports = 0 }
        in_ports && /^      - / {
            count++
            if ($0 !~ /127\.0\.0\.1:/) bad = 1
        }
        END { print (bad ? "bad" : (count > 0 ? "ok" : "none")) }
    ')
    if [ "$port_check" = "ok" ]; then
        ok "observability: $svc publishes only 127.0.0.1 ports"
    else
        bad "observability: $svc port publish policy violated ($port_check)"
    fi
    if printf '%s\n' "$block" | grep -Fq -- 'container_name:'; then
        ok "observability: $svc has explicit container name (alias contract unchanged)"
    else
        bad "observability: $svc container name missing"
    fi
done
need_line "$OBS" '127.0.0.1:${OTEL_COLLECTOR_HTTP_PORT:-4318}:4318' 'observability: collector OTLP/HTTP loopback publish'
need_line "$OBS" '127.0.0.1:${OTEL_COLLECTOR_GRPC_PORT:-4317}:4317' 'observability: collector OTLP/gRPC loopback publish'
need_line "$OBS" '127.0.0.1:${TEMPO_QUERY_PORT:-3200}:3200' 'observability: Tempo query loopback publish'
forbid_regex "$OBS" '^[[:space:]]*-[[:space:]]*["'"'"']?0\.0\.0\.0:' 'observability: no 0.0.0.0 host publish'
forbid_regex "$OBS" '^[[:space:]]*-[[:space:]]*["'"'"']?:[0-9]' 'observability: no wildcard host publish'

# Tempo expected-noise policy preserved (R1.6).
if grep -Eq '^[[:space:]]+log_level:[[:space:]]*error[[:space:]]*$' "$TEMPO_CFG"; then
    ok 'tempo: log_level is error'
else
    bad 'tempo: log_level error missing or changed'
fi
need_line "$OTEL_CFG" 'limit_mib: 256' 'otel-collector: memory_limiter 256MiB preserved'
need_line "$OTEL_CFG" 'endpoint: http://tempo:4318' 'otel-collector: Tempo exporter alias preserved'

# Binder warnings must document container-internal 0.0.0.0 / dev-only posture.
for f in "$OBS" "$OTEL_CFG" "$TEMPO_CFG" "$DOC"; do
    label=${f#"$ROOT"/}
    if grep -Eiq 'container-internal|inside the container' "$f"; then
        ok "$label: documents container-internal 0.0.0.0 bind"
    else
        bad "$label: missing container-internal bind warning"
    fi
    if grep -Eiq 'dev-only|single-host' "$f"; then
        ok "$label: documents dev-only/single-host isolation"
    else
        bad "$label: missing dev-only isolation note"
    fi
    if grep -Eiq 'loopback' "$f"; then
        ok "$label: documents loopback-only host publishing"
    else
        bad "$label: missing loopback publish note"
    fi
done
for f in "$OBS" "$OTEL_CFG" "$TEMPO_CFG"; do
    need_line "$f" '0.0.0.0' "${f#"$ROOT"/}: explicit container bind 0.0.0.0"
done
need_line "$DOC" '0.0.0.0' 'docs: bind warning mentions 0.0.0.0'
if grep -Eiq 'firewall|isolate' "$DOC"; then
    ok 'docs: production network isolation/firewall documented'
else
    bad 'docs: missing production network isolation/firewall note'
fi

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
