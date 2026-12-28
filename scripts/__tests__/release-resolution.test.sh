#!/usr/bin/env bash
# Runnable checks for the manifest-driven shell install/upgrade path.
#
# Covers the four transitions that matter:
#   1. a signed manifest resolves to every Compose image variable;
#   2. production fails closed with no manifest, no key or a bad signature;
#   3. local-build still resolves without a manifest;
#   4. a configured manifest overrides stale image tags in .env, while the
#      no-manifest path keeps the old .env behavior.
#
#   bash scripts/__tests__/release-resolution.test.sh
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
ROOT=$(cd -- "${SCRIPT_DIR}/.." && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

cd "$ROOT"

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

if ! command -v bun >/dev/null 2>&1; then
    printf 'skip release resolution (bun is not installed)\n'
    exit 0
fi

run_case() {
    local name=$1 want=$2 out=$3 err=$4
    shift 4
    local got=0
    "$@" >"$out" 2>"$err" || got=$?
    if [ "$got" -eq "$want" ]; then
        ok "$name"
    else
        bad "$name (exit ${got}, want ${want})"
        sed -n '1,8p' "$err" >&2 || true
    fi
}

contains() {
    local file=$1 text=$2 name=$3
    if grep -Fq -- "$text" "$file"; then
        ok "$name"
    else
        bad "$name (missing: $text)"
    fi
}

not_contains() {
    local file=$1 text=$2 name=$3
    if grep -Fq -- "$text" "$file"; then
        bad "$name (unexpected: $text)"
    else
        ok "$name"
    fi
}

RELEASE="${WORK}/release"
bun --bun scripts/__tests__/fixtures/make-release.ts --out "$RELEASE" >/dev/null

DIGEST="sha256:$(printf 'a%.0s' {1..64})"
BFF_REF="ghcr.io/acme/deployer/bff@${DIGEST}"
MANIFEST="${RELEASE}/release-manifest.json"
PUBLIC_KEY="${RELEASE}/release-public.pem"

# ── 1. signed manifest → every image variable ───────────────────────────────
run_case "registry manifest resolves in production" 0 \
    "${WORK}/signed.out" "${WORK}/signed.err" \
    env DEPLOYER_ENV=production \
    DEPLOYER_RELEASE_MANIFEST_URL="$MANIFEST" \
    DEPLOYER_RELEASE_PUBLIC_KEY_FILE="$PUBLIC_KEY" \
    bun --bun scripts/resolve-release.ts
contains "${WORK}/signed.out" "DEPLOYER_BFF_IMAGE='${BFF_REF}'" \
    "manifest supplies DEPLOYER_BFF_IMAGE"
contains "${WORK}/signed.out" "DEPLOYER_SVC_ORCHESTRATOR_IMAGE='ghcr.io/acme/deployer/orchestrator@${DIGEST}'" \
    "manifest supplies the orchestrator image"
contains "${WORK}/signed.out" "DEPLOYER_SETUP_IMAGE='ghcr.io/acme/deployer/setup@${DIGEST}'" \
    "manifest supplies the setup image"
contains "${WORK}/signed.out" "DEPLOYER_SCANNER_RUNNER_IMAGE='ghcr.io/acme/deployer/scannerRunner@${DIGEST}'" \
    "manifest supplies every PLATFORM_IMAGE_ENV key"
contains "${WORK}/signed.out" "DEPLOYER_WORKER_EXECUTION_IMAGE='ghcr.io/acme/deployer/workerExecution@${DIGEST}'" \
    "manifest supplies standalone worker images"
contains "${WORK}/signed.out" "DEPLOYER_WORKER_EXECUTION_VERSION='9.9.9'" \
    "manifest supplies worker service versions"
contains "${WORK}/signed.out" "DEPLOYER_RELEASE_VERSION='9.9.9'" \
    "resolution records the release version"
contains "${WORK}/signed.out" "DEPLOYER_IMAGE_SOURCE='registry'" \
    "resolution records the image source"
contains "${WORK}/signed.out" "DEPLOYER_RESOLVED_RELEASE=1" \
    "resolution records the manifest-mode marker"

run_case "detached .sig verifies against the public key" 0 \
    "${WORK}/detached.out" "${WORK}/detached.err" \
    env DEPLOYER_ENV=production \
    DEPLOYER_RELEASE_MANIFEST_URL="${RELEASE}/release-detached.json" \
    DEPLOYER_RELEASE_PUBLIC_KEY_FILE="$PUBLIC_KEY" \
    bun --bun scripts/resolve-release.ts --check
contains "${WORK}/detached.out" "release: 9.9.9" \
    "detached signature resolves the same release"

# ── 2. production fails closed ──────────────────────────────────────────────
run_case "production refuses a missing manifest" 1 \
    "${WORK}/missing.out" "${WORK}/missing.err" \
    env DEPLOYER_ENV=production DEPLOYER_RELEASE_MANIFEST_URL= \
    bun --bun scripts/resolve-release.ts
contains "${WORK}/missing.err" "DEPLOYER_RELEASE_MANIFEST_URL" \
    "missing-manifest error names the variable"

run_case "production refuses a missing verification key" 1 \
    "${WORK}/nokey.out" "${WORK}/nokey.err" \
    env DEPLOYER_ENV=production \
    DEPLOYER_RELEASE_MANIFEST_URL="$MANIFEST" \
    DEPLOYER_RELEASE_PUBLIC_KEY= \
    DEPLOYER_RELEASE_PUBLIC_KEY_FILE= \
    bun --bun scripts/resolve-release.ts
contains "${WORK}/nokey.err" "DEPLOYER_RELEASE_PUBLIC_KEY" \
    "missing-key error names the variable"

run_case "a tampered manifest is rejected" 1 \
    "${WORK}/badsig.out" "${WORK}/badsig.err" \
    env DEPLOYER_ENV=production \
    DEPLOYER_RELEASE_MANIFEST_URL="${RELEASE}/release-bad.json" \
    DEPLOYER_RELEASE_PUBLIC_KEY_FILE="$PUBLIC_KEY" \
    bun --bun scripts/resolve-release.ts
contains "${WORK}/badsig.err" "signature" \
    "bad-signature error mentions the signature"

# ── 3. local-build still works ──────────────────────────────────────────────
run_case "local-build resolves without a manifest" 0 \
    "${WORK}/local.out" "${WORK}/local.err" \
    env DEPLOYER_ENV=local DEPLOYER_IMAGE_SOURCE=local-build \
    DEPLOYER_RELEASE_VERSION=1.4.2-local.1 \
    bun --bun scripts/resolve-release.ts
contains "${WORK}/local.out" "DEPLOYER_BFF_IMAGE='deployer-svc-bff:local'" \
    "local-build supplies :local references"
contains "${WORK}/local.out" "DEPLOYER_WORKER_EXECUTION_IMAGE='deployer-worker-execution:local'" \
    "local-build supplies standalone worker references"
contains "${WORK}/local.out" "DEPLOYER_IMAGE_SOURCE='local-build'" \
    "local-build records its source"
contains "${WORK}/local.out" "DEPLOYER_RESOLVED_RELEASE=1" \
    "local-build is still a resolved release"

run_case "production refuses local-build without the opt-in" 1 \
    "${WORK}/localprod.out" "${WORK}/localprod.err" \
    env DEPLOYER_ENV=production DEPLOYER_IMAGE_SOURCE=local-build \
    bun --bun scripts/resolve-release.ts
contains "${WORK}/localprod.err" "DEPLOYER_ALLOW_LOCAL_BUILD" \
    "local-build refusal names the opt-in"

run_case "production allows an air-gapped local build explicitly" 0 \
    "${WORK}/airgap.out" "${WORK}/airgap.err" \
    env DEPLOYER_ENV=production DEPLOYER_IMAGE_SOURCE=local-build \
    DEPLOYER_ALLOW_LOCAL_BUILD=1 \
    bun --bun scripts/resolve-release.ts
contains "${WORK}/airgap.out" "DEPLOYER_IMAGE_SOURCE='local-build'" \
    "air-gapped production resolves the local source"

run_case "--json emits the resolution" 0 \
    "${WORK}/json.out" "${WORK}/json.err" \
    env DEPLOYER_ENV=production \
    DEPLOYER_RELEASE_MANIFEST_URL="$MANIFEST" \
    DEPLOYER_RELEASE_PUBLIC_KEY_FILE="$PUBLIC_KEY" \
    bun --bun scripts/resolve-release.ts --json
contains "${WORK}/json.out" '"source": "registry"' \
    "--json records the image source"
contains "${WORK}/json.out" '"releaseVersion": "9.9.9"' \
    "--json records the release version"
contains "${WORK}/json.out" "\"DEPLOYER_BFF_IMAGE\": \"${BFF_REF}\"" \
    "--json records the resolved image map"

# ── 4. publication artifacts validate without an upload ────────────────────
run_case "publish --check validates the five release files" 0 \
    "${WORK}/publish.out" "${WORK}/publish.err" \
    env DEPLOYER_RELEASE_BUCKET=s3://releases.example \
    DEPLOYER_RELEASE_CDN_URL=https://cdn.example \
    DEPLOYER_RELEASE_PUBLIC_KEY_FILE="$PUBLIC_KEY" \
    bun --bun scripts/publish-release.ts --check \
    --out "$RELEASE" --setup-ui-dir "${RELEASE}/setup-ui"
contains "${WORK}/publish.out" "s3://releases.example/releases/9.9.9/release-manifest.json" \
    "publication targets the release prefix"
contains "${WORK}/publish.out" "s3://releases.example/releases/9.9.9/setup-ui-artifact.json" \
    "publication includes setup-ui-artifact.json"

run_case "publish --dry-run prints aws cp/sync commands" 0 \
    "${WORK}/publish-dry.out" "${WORK}/publish-dry.err" \
    env DEPLOYER_RELEASE_BUCKET=releases.example \
    DEPLOYER_RELEASE_CDN_URL=https://cdn.example \
    bun --bun scripts/publish-release.ts --dry-run \
    --out "$RELEASE" --setup-ui-dir "${RELEASE}/setup-ui"
contains "${WORK}/publish-dry.out" "+ aws s3 cp" \
    "dry-run prints aws s3 cp"
contains "${WORK}/publish-dry.out" "+ aws s3 sync" \
    "dry-run prints aws s3 sync"

# ── 5. manifest overrides .env, no-manifest fallback is unchanged ──────────
ENV_FILE="${WORK}/deployment.env"
cat >"$ENV_FILE" <<'EOF'
COMPOSE_PROJECT_NAME=release-test
AUTH_SECRET=0123456789012345678901234567890123456789
MANAGED_GLOBAL_DB_PASSWORD=0123456789012345678901234567890123456789
SETUP_CLAIM_TOKEN=release-test-claim
DEPLOYER_SVC_ORCHESTRATOR_IMAGE=registry.example/stale-orchestrator:latest
DEPLOYER_SETUP_IMAGE=registry.example/stale-setup:latest
DEPLOYER_BFF_IMAGE=registry.example/stale-bff:latest
DEPLOYER_SVC_HEALTH_IMAGE=registry.example/stale-health:latest
DEPLOYER_SVC_IDENTITY_IMAGE=registry.example/stale-identity:latest
DEPLOYER_SVC_PROJECT_IMAGE=registry.example/stale-project:latest
DEPLOYER_SVC_FLEET_IMAGE=registry.example/stale-fleet:latest
DEPLOYER_SVC_RUNTIME_IMAGE=registry.example/stale-runtime:latest
DEPLOYER_SVC_JOBS_IMAGE=registry.example/stale-jobs:latest
DEPLOYER_SVC_AGENT_IMAGE=registry.example/stale-agent:latest
DEPLOYER_WORKER_EXECUTION_IMAGE=registry.example/stale-worker-execution:latest
DEPLOYER_WORKER_DELIVERY_IMAGE=registry.example/stale-worker-delivery:latest
DEPLOYER_WORKER_MAINTENANCE_IMAGE=registry.example/stale-worker-maintenance:latest
DEPLOYER_WORKER_RECONCILIATION_IMAGE=registry.example/stale-worker-reconciliation:latest
DEPLOYER_WEB_IMAGE=registry.example/stale-web:latest
DEPLOYER_DOC_IMAGE=registry.example/stale-doc:latest
NODE_AGENT_IMAGE=registry.example/stale-node-agent:latest
EOF

if docker info >/dev/null 2>&1; then
    run_case "installer dry-run uses the manifest over .env" 0 \
        "${WORK}/install-manifest.out" "${WORK}/install-manifest.err" \
        env DEPLOYER_ENV=production \
        DEPLOYER_RELEASE_MANIFEST_URL="$MANIFEST" \
        DEPLOYER_RELEASE_PUBLIC_KEY_FILE="$PUBLIC_KEY" \
        bash scripts/install.sh --dry-run --project release-test --env-file "$ENV_FILE"
    contains "${WORK}/install-manifest.out" "DEPLOYER_BFF_IMAGE                 ${BFF_REF}" \
        "installer preview prints the resolved image"
    contains "${WORK}/install-manifest.out" "docker pull ${BFF_REF}" \
        "installer pulls the resolved digest"
    not_contains "${WORK}/install-manifest.out" "registry.example/stale-bff:latest" \
        "installer ignores the stale .env tag"

    run_case "upgrade dry-run uses the manifest over .env" 0 \
        "${WORK}/upgrade-manifest.out" "${WORK}/upgrade-manifest.err" \
        env DEPLOYER_ENV=production \
        DEPLOYER_RELEASE_MANIFEST_URL="$MANIFEST" \
        DEPLOYER_RELEASE_PUBLIC_KEY_FILE="$PUBLIC_KEY" \
        bash scripts/upgrade.sh --dry-run --project release-test --env-file "$ENV_FILE"
    contains "${WORK}/upgrade-manifest.out" "release                      9.9.9 (registry)" \
        "upgrade preview names the resolved release"
    contains "${WORK}/upgrade-manifest.out" "ghcr.io/acme/deployer/orchestrator@${DIGEST}" \
        "upgrade preview uses the resolved orchestrator"
    not_contains "${WORK}/upgrade-manifest.out" "registry.example/stale-orchestrator:latest" \
        "upgrade ignores the stale .env tag"

    run_case "installer dry-run keeps .env behavior without a manifest" 0 \
        "${WORK}/install-env.out" "${WORK}/install-env.err" \
        env DEPLOYER_ENV=production DEPLOYER_RELEASE_MANIFEST_URL= \
        bash scripts/install.sh --dry-run --project release-test --env-file "$ENV_FILE"
    contains "${WORK}/install-env.out" "Pulling DEPLOYER_BFF_IMAGE=registry.example/stale-bff:latest" \
        "fallback still pulls the .env image tag"
else
    printf 'skip install/upgrade dry-run (no docker daemon)\n'
fi

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
