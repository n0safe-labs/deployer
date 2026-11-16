#!/usr/bin/env bash
set -u
cd "$(dirname "$0")/../apps/api/tier/orchestrator" || exit 1
TMP=$(mktemp -d)
export NODE_LOCAL_DB_PATH="$TMP/local.db"
export ORCHESTRATOR_STATE_FILE="$TMP/state.json"
export ORCHESTRATOR_MODE=compose
export APP_PORT=3100
export WAIT_FOR_SETUP_URL=""
timeout 40 bun run start >"$TMP/boot.log" 2>&1 &
PID=$!
for _ in $(seq 1 40); do
  sleep 0.5
  if curl -fsS "http://127.0.0.1:3100/health" >/dev/null 2>&1; then break; fi
done
echo "--- gate ---"
curl -sS "http://127.0.0.1:3100/orchestrator/gate?service=setup" || true
echo
echo "--- status ---"
curl -sS "http://127.0.0.1:3100/orchestrator/status" || true
echo
sleep 4
echo "--- gate after the reconcile tick ---"
curl -sS "http://127.0.0.1:3100/orchestrator/gate?service=setup" || true
echo
curl -sS "http://127.0.0.1:3100/orchestrator/gate?service=bff" || true
echo
echo "--- status after the reconcile tick ---"
curl -sS "http://127.0.0.1:3100/orchestrator/status" || true
echo
echo "--- setup state (moved surface) ---"
curl -sS -o /dev/null -w "%{http_code}\n" "http://127.0.0.1:3100/setup/state" || true
echo "--- log tail ---"
cp "$TMP/boot.log" /tmp/orchestrator-boot.log
tail -60 "$TMP/boot.log"
kill "$PID" 2>/dev/null
wait "$PID" 2>/dev/null
