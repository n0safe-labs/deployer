#!/usr/bin/env bash
# R2.3 / DL-086: the edge connector's logs must be truthful, rate-limited and secret-free.
#
# No test framework and no Docker: fake spec + fake cloudflared script, assertions on the log.
#
#   bash scripts/__tests__/edge-connector.test.sh
set -euo pipefail

ROOT=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd)
CONNECTOR="${ROOT}/infra/docker/compose/common/edge-connector/connector.sh"

WORK=$(mktemp -d)
CONNECTOR_STATE_FILE="${WORK}/edge-connector.state"
export CONNECTOR_STATE_FILE
pids=()
cleanup() {
    for p in "${pids[@]:-}"; do
        if [ -n "$p" ] && kill -0 "$p" 2>/dev/null; then
            kill -TERM "$p" 2>/dev/null || true
            sleep 0.05
            kill -KILL "$p" 2>/dev/null || true
        fi
    done
    rm -rf "$WORK"
}
trap cleanup EXIT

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

count_lines() {
    grep -c -- "$2" "$1" 2>/dev/null || true
}

wait_for() {
    local file=$1 pattern=$2 tries=${3:-40} i
    for ((i = 0; i < tries; i++)); do
        if grep -q -- "$pattern" "$file" 2>/dev/null; then return 0; fi
        sleep 0.1
    done
    return 1
}

wait_for_count() {
    local file=$1 pattern=$2 want=$3 tries=${4:-40} i
    for ((i = 0; i < tries; i++)); do
        if [ "$(count_lines "$file" "$pattern")" -ge "$want" ]; then return 0; fi
        sleep 0.1
    done
    return 1
}

wait_state() {
    local kind=$1 tries=${2:-40} i
    for ((i = 0; i < tries; i++)); do
        if grep -qx "kind=$kind" "$CONNECTOR_STATE_FILE" 2>/dev/null; then return 0; fi
        sleep 0.1
    done
    return 1
}

stop_proc() {
    local p=$1 i
    if kill -0 "$p" 2>/dev/null; then
        kill -TERM "$p" 2>/dev/null || true
        for ((i = 0; i < 60; i++)); do
            kill -0 "$p" 2>/dev/null || break
            sleep 0.05
        done
        if kill -0 "$p" 2>/dev/null; then kill -KILL "$p" 2>/dev/null || true; fi
        wait "$p" 2>/dev/null || true
    fi
}

# Syntax check.
if sh -n "$CONNECTOR"; then
    ok "sh -n connector.sh"
else
    bad "sh -n connector.sh"
fi

# ── missing spec: initial waiting logged once, still-waiting rate-limited ──
wait_dir="${WORK}/wait"
mkdir -p "$wait_dir"
wait_spec="${wait_dir}/edge-connector.spec"
wait_log="${wait_dir}/connector.log"
SPEC="$wait_spec" CLOUDFLARED_BIN="${WORK}/unused" CONNECTOR_INTERVAL=0.1 WAIT_LOG_INTERVAL=1 \
    sh "$CONNECTOR" >"$wait_log" 2>&1 &
wait_pid=$!
pids+=("$wait_pid")

check "missing spec logs initial waiting" wait_for "$wait_log" 'INFO waiting for spec' 30
check "init log names spec, bin and interval" grep -q ' INFO init spec=.* bin=.* interval=.* wait_log_interval=' "$wait_log"
check "log lines have ISO UTC timestamp and prefix" \
    grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z \[edge-connector\] ' "$wait_log"
check "still waiting appears after WAIT_LOG_INTERVAL" wait_for "$wait_log" 'still waiting for spec' 40
check "healthcheck: state records idle absence" wait_state absent 30
if SPEC="$wait_spec" sh "$CONNECTOR" --healthcheck >"${WORK}/hc-wait.out" 2>"${WORK}/hc-wait.err"; then
    ok "healthcheck: absent spec is healthy idle"
else
    bad "healthcheck: absent spec should be healthy idle"
fi
check "healthcheck: absent spec reports idle reason" grep -q 'healthy: no connector requested' "${WORK}/hc-wait.out"
sleep 0.2
stop_proc "$wait_pid"
check "initial waiting logged once" test "$(count_lines "$wait_log" 'INFO waiting for spec')" -eq 1
check "wait log is rate-limited" test "$(count_lines "$wait_log" 'still waiting for spec')" -le 2
check "still waiting carries elapsed and attempts" grep -q 'elapsed=[0-9]*s attempts=[0-9]*' "$wait_log"

# ── valid spec: start, child exit 7, restart, no secret leak ──
valid_dir="${WORK}/valid"
mkdir -p "${valid_dir}/bin"
valid_spec="${valid_dir}/edge-connector.spec"
valid_log="${valid_dir}/connector.log"
valid_bin="${valid_dir}/bin/cloudflared"
case_dir="$valid_dir"
sed "s|@WORK@|${case_dir}|g" >"$valid_bin" <<'EOF'
#!/bin/sh
W='@WORK@'
n=0
[ -f "$W/count" ] && n=$(cat "$W/count")
n=$((n + 1))
printf '%s\n' "$n" >"$W/count"
printf '%s\n' "${TUNNEL_TOKEN-}" >"$W/token"
printf '%s\n' "$@" >"$W/args"
if [ "$n" -eq 1 ]; then
    exit 7
fi
exec sleep 30
EOF
chmod +x "$valid_bin"
cat >"$valid_spec" <<'EOF'
image:cloudflare/cloudflared:test
entrypoint:cloudflared
arg:tunnel
arg:--no-autoupdate
arg:run
arg:--url=https://example.invalid/arg-secret-4b2
env:TUNNEL_TOKEN=env-secret-7c1
EOF

SPEC="$valid_spec" CLOUDFLARED_BIN="$valid_bin" CONNECTOR_INTERVAL=0.1 WAIT_LOG_INTERVAL=60 \
    sh "$CONNECTOR" >"$valid_log" 2>&1 &
valid_pid=$!
pids+=("$valid_pid")

check "valid spec starts cloudflared" wait_for_count "$valid_log" 'starting cloudflared pid=' 1 30
check "healthcheck: state records running pid" wait_state running 30
check "child exit code 7 is logged" wait_for "$valid_log" 'cloudflared exited code=7 signal=none' 40
check "connector restarts after child exit" wait_for_count "$valid_log" 'starting cloudflared pid=' 2 40
check "healthcheck: restarted state records running pid" wait_state running 30
if SPEC="$valid_spec" CLOUDFLARED_BIN="$valid_bin" sh "$CONNECTOR" --healthcheck >"${valid_dir}/hc.out" 2>"${valid_dir}/hc.err"; then
    ok "healthcheck: valid spec with running cloudflared is healthy"
else
    bad "healthcheck: valid spec with running cloudflared failed"
fi
check "healthcheck: running state reports pid" grep -q 'healthy: cloudflared pid=' "${valid_dir}/hc.out"
sleep 0.2
stop_proc "$valid_pid"
check "restart reason is logged" grep -q 'reason=restart-after-exit' "$valid_log"
check "child exit logged once" test "$(count_lines "$valid_log" 'cloudflared exited code=7 signal=none')" -eq 1
check "credential reached child environment" grep -q '^env-secret-7c1$' "$valid_dir/token"
check "spec args reached child" grep -q 'arg-secret-4b2' "$valid_dir/args"
check "env token never appears in logs" bash -c '! grep -q "env-secret-7c1" "$1"' _ "$valid_log"
check "arg token never appears in logs" bash -c '! grep -q "arg-secret-4b2" "$1"' _ "$valid_log"
check "trap logs stop reason" grep -q 'stopping cloudflared .*reason=signal-TERM' "$valid_log"
check "expected stop not logged as exit" test "$(count_lines "$valid_log" 'cloudflared exited')" -eq 1

# ── invalid entrypoint: refused once, not retried every tick, bin never run ──
bad_dir="${WORK}/invalid"
mkdir -p "${bad_dir}/bin"
bad_spec="${bad_dir}/edge-connector.spec"
bad_log="${bad_dir}/connector.log"
bad_bin="${bad_dir}/bin/cloudflared"
printf '%s\n' '#!/bin/sh' "touch '${bad_dir}/ran'" >"$bad_bin"
chmod +x "$bad_bin"
cat >"$bad_spec" <<'EOF'
entrypoint:/bin/sh
arg:-c
arg:echo pwned
env:TOKEN=refused-secret-9a3
EOF

SPEC="$bad_spec" CLOUDFLARED_BIN="$bad_bin" CONNECTOR_INTERVAL=0.1 WAIT_LOG_INTERVAL=60 \
    sh "$CONNECTOR" >"$bad_log" 2>&1 &
bad_pid=$!
pids+=("$bad_pid")

check "refused entrypoint is logged" wait_for "$bad_log" 'refused entrypoint' 30
check "healthcheck: state records refused spec" wait_state refused 30
if SPEC="$bad_spec" sh "$CONNECTOR" --healthcheck >"${bad_dir}/hc.out" 2>"${bad_dir}/hc.err"; then
    bad "healthcheck: refused spec should be unhealthy"
else
    ok "healthcheck: refused spec is unhealthy"
fi
check "healthcheck: refused spec reports reason" grep -q 'spec refused (invalid entrypoint)' "${bad_dir}/hc.err"
sleep 0.5
stop_proc "$bad_pid"
check "refused entrypoint logged once" test "$(count_lines "$bad_log" 'refused entrypoint')" -eq 1
check "refused spec never starts cloudflared" test "$(count_lines "$bad_log" 'starting cloudflared')" -eq 0
check "refused spec never executes bin" test ! -e "${bad_dir}/ran"
check "refused spec secret never appears in logs" bash -c '! grep -q "refused-secret-9a3" "$1"' _ "$bad_log"

# ── empty spec is refused once, distinct from absent ──
empty_dir="${WORK}/empty"
mkdir -p "$empty_dir"
empty_spec="${empty_dir}/edge-connector.spec"
empty_log="${empty_dir}/connector.log"
: >"$empty_spec"
SPEC="$empty_spec" CLOUDFLARED_BIN="${WORK}/unused" CONNECTOR_INTERVAL=0.1 WAIT_LOG_INTERVAL=60 \
    sh "$CONNECTOR" >"$empty_log" 2>&1 &
empty_pid=$!
pids+=("$empty_pid")

check "empty spec is refused" wait_for "$empty_log" 'present but empty: refused' 30
check "healthcheck: state records empty spec" wait_state empty 30
if SPEC="$empty_spec" sh "$CONNECTOR" --healthcheck >"${empty_dir}/hc.out" 2>"${empty_dir}/hc.err"; then
    bad "healthcheck: empty spec should be unhealthy"
else
    ok "healthcheck: empty spec is unhealthy"
fi
check "healthcheck: empty spec reports reason" grep -q 'spec present but empty' "${empty_dir}/hc.err"
sleep 0.4
stop_proc "$empty_pid"
check "empty spec refused once" test "$(count_lines "$empty_log" 'present but empty: refused')" -eq 1
check "empty spec does not log absent waiting" test "$(count_lines "$empty_log" 'waiting for spec')" -eq 0

# ── spec absent after present: stop with reason and no connector wanted ──
gone_dir="${WORK}/gone"
mkdir -p "${gone_dir}/bin"
gone_spec="${gone_dir}/edge-connector.spec"
gone_log="${gone_dir}/connector.log"
gone_bin="${gone_dir}/bin/cloudflared"
printf '%s\n' '#!/bin/sh' 'exec sleep 30' >"$gone_bin"
chmod +x "$gone_bin"
cat >"$gone_spec" <<'EOF'
entrypoint:cloudflared
arg:tunnel
arg:run
EOF
SPEC="$gone_spec" CLOUDFLARED_BIN="$gone_bin" CONNECTOR_INTERVAL=0.1 WAIT_LOG_INTERVAL=60 \
    sh "$CONNECTOR" >"$gone_log" 2>&1 &
gone_pid=$!
pids+=("$gone_pid")

check "running spec starts child" wait_for "$gone_log" 'starting cloudflared pid=' 30
gone_child=$(sed -n 's/.*starting cloudflared pid=\([0-9][0-9]*\).*/\1/p' "$gone_log" | tail -1)
rm -f "$gone_spec"
check "removing spec logs no connector wanted" wait_for "$gone_log" 'no connector wanted' 40
check "stopping reason is spec absent" grep -q 'stopping cloudflared .*reason=spec-absent' "$gone_log"
check "removed spec stops child" bash -c '! kill -0 "$1" 2>/dev/null' _ "$gone_child"
check "healthcheck: state returns to absent" wait_state absent 30
if SPEC="$gone_spec" sh "$CONNECTOR" --healthcheck >"${gone_dir}/hc.out" 2>"${gone_dir}/hc.err"; then
    ok "healthcheck: spec absence after runtime returns to healthy idle"
else
    bad "healthcheck: spec absence after runtime should be healthy idle"
fi
stop_proc "$gone_pid"

printf '\n%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
