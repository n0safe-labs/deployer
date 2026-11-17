#!/usr/bin/env bash
# =====================================================================
# One-shot: boot a consistent stack snapshot, start the support services,
# run the journey specs, write /tmp/opencode/journey-report.txt.
#
# WHY A SNAPSHOT: the working tree carries other agents' in-flight edits, so
# building it is not deterministic. The platform under test is a copy of the
# working tree (it holds the gate fix the boot needs) that the script can
# rebuild at any time without touching the checkout.
# =====================================================================
set -uo pipefail

MAIN="/home/sebille/Bureau/projects/workspace/products/internal/deployer"
STACK="/tmp/opencode/work-stack"
PROJECT="e2e-work"
REPORT="/tmp/opencode/journey-report.txt"
LOG="/tmp/opencode/run-journeys.log"

exec > >(tee -a "$LOG") 2>&1

echo "=== $(date -Is) run starting"

if [ ! -d "$STACK/node_modules" ]; then
    echo "--- staging the platform snapshot at $STACK"
    rm -rf "$STACK"
    mkdir -p "$STACK"
    (cd "$MAIN" && git archive HEAD | tar -x -C "$STACK")
    rsync -a \
        --exclude node_modules --exclude .git --exclude dist --exclude .next \
        --exclude .turbo --exclude vendor \
        "$MAIN/" "$STACK/"
    cp -a "$MAIN/vendor" "$STACK/vendor"
    (cd "$STACK" && bun install --frozen-lockfile) || exit 1
fi

echo "--- support containers"
cd "$MAIN" || exit 1
docker compose -f playwright/support/docker-compose.e2e.yml up -d --wait || true

echo "--- host support services"
curl -fsS -m 2 http://127.0.0.1:15354/health >/dev/null 2>&1 ||
    (setsid nohup bun playwright/support/dns-server.ts --zone /tmp/deployer-e2e-zone.json >/tmp/opencode/dns.log 2>&1 &)
curl -fsS -m 2 http://127.0.0.1:9099/health >/dev/null 2>&1 ||
    (setsid nohup bun playwright/support/webhook-sink.ts >/tmp/opencode/sink.log 2>&1 &)

echo "--- booting the platform (project $PROJECT)"
E2E_STACK_ROOT="$STACK" COMPOSE_PROJECT_NAME="$PROJECT" \
    bash playwright/boot-stack.sh --build
BOOT=$?
echo "--- boot exit: $BOOT"

if [ -f playwright/.env.e2e ]; then
    set -a
    # shellcheck disable=SC1091
    . playwright/.env.e2e
    set +a
fi

echo "--- running the journeys"
PLAYWRIGHT_JSON_OUTPUT_NAME=/tmp/opencode/playwright.json \
    bunx playwright test \
    -c apps/web/src/e2e/playwright/playwright.config.ts \
    --reporter=list,json --timeout=300000
TESTS=$?

{
    echo "=== $(date -Is) boot=$BOOT tests=$TESTS"
    echo "E2E_BASE_URL=${E2E_BASE_URL:-}"
    echo "E2E_API_URL=${E2E_API_URL:-}"
    bunx playwright test \
        -c apps/web/src/e2e/playwright/playwright.config.ts \
        --reporter=list 2>&1 | tail -80
} >"$REPORT"

echo "=== $(date -Is) done (boot=$BOOT tests=$TESTS); report: $REPORT"
