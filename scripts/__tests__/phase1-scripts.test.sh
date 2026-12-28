#!/usr/bin/env bash
# Runnable check for the phase-1 installer/backup/restore scripts (OPS-006/OPS-013).
# No test framework: asserts, a temp dir, and real invocations.
#
#   bash scripts/__tests__/phase1-scripts.test.sh
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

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
expect_exit() {
    local want=$1 name=$2
    shift 2
    local got=0
    "$@" >/dev/null 2>&1 || got=$?
    if [ "$got" -eq "$want" ]; then ok "$name"; else bad "$name (exit ${got}, want ${want})"; fi
}

for script in install.sh upgrade.sh bootstrap.sh backup.sh backup-schedule.sh restore.sh \
    pin-postgres-placement.sh e2e/prod-handover.sh; do
    if bash -n "${SCRIPT_DIR}/${script}"; then ok "syntax ${script}"; else bad "syntax ${script}"; fi
done

# The release wiring: both compose-owned images are pull vars, and setup is
# retagged to the name the tracked Compose file actually uses.
for var in DEPLOYER_SVC_ORCHESTRATOR_IMAGE DEPLOYER_SETUP_IMAGE; do
    if grep -q "^    ${var}$" "${SCRIPT_DIR}/install.sh"; then
        ok "installer pulls ${var}"
    else
        bad "installer does not pull ${var}"
    fi
done
if grep -q 'setup-prod:latest' "${SCRIPT_DIR}/install.sh" &&
    grep -q 'docker tag' "${SCRIPT_DIR}/install.sh"; then
    ok "installer retags the setup image for Compose"
else
    bad "installer does not retag the setup image"
fi
if grep -q 'DEPLOYER_SVC_ORCHESTRATOR_IMAGE' "${SCRIPT_DIR}/upgrade.sh" &&
    grep -q 'DEPLOYER_SETUP_IMAGE' "${SCRIPT_DIR}/upgrade.sh"; then
    ok "upgrade targets the Compose-owned orchestrator and setup"
else
    bad "upgrade misses the Compose-owned orchestrator or setup"
fi

# A synthetic multi-database snapshot exercises checksum + manifest parsing
# without Docker.
snapshot="${WORK}/snapshot"
mkdir -p "$snapshot"
printf 'not-a-real-dump' >"${snapshot}/postgres-deployer.dump"
printf 'not-a-real-dump' >"${snapshot}/postgres-identity_db.dump"
printf 'not-a-real-dump' >"${snapshot}/postgres-project_db.dump"
printf 'not-a-real-dump' >"${snapshot}/postgres-runtime_db.dump"
printf 'not-a-real-dump' >"${snapshot}/postgres-fleet_db.dump"
printf 'not-a-real-dump' >"${snapshot}/postgres-health_db.dump"
printf 'not-a-real-dump' >"${snapshot}/postgres-platform_db.dump"
printf 'CREATE ROLE deployer;\n' >"${snapshot}/postgres-roles.sql"
cat >"${snapshot}/manifest.env" <<'EOF'
CREATED_AT=2026-11-16T00:00:00Z
HOSTNAME=test
PROJECT=nextjs-nestjs
PG_DATABASE=deployer
PG_DATABASES=deployer identity_db project_db runtime_db fleet_db health_db platform_db
PG_USER=deployer
PG_DUMP=postgres-deployer.dump
PG_ROLES_DUMP=postgres-roles.sql
PG_IMAGE=postgres:16-alpine
PG_VOLUME=deployer_postgres_data
VOLUMES=
MESH_ROSTER_VOLUME=deployer-node-agent-data
SECRETS_VOLUME=nextjs-nestjs_api_local_db_data_prod
EOF
(cd "$snapshot" && sha256sum ./*.dump ./*.sql manifest.env >SHA256SUMS)

expect_exit 0 "restore --verify-only accepts a valid multi-database snapshot" \
    "${SCRIPT_DIR}/restore.sh" "$snapshot" --verify-only
if grep -q 'Databases: .*identity_db.*platform_db' < <("${SCRIPT_DIR}/restore.sh" "$snapshot" --verify-only); then
    ok "restore --verify-only reports the multi-database list"
else
    bad "restore --verify-only reports the multi-database list"
fi

# Legacy phase-1 snapshots with only the global database remain verifiable.
legacy="${WORK}/legacy-snapshot"
mkdir -p "$legacy"
printf 'not-a-real-dump' >"${legacy}/postgres-deployer.dump"
cat >"${legacy}/manifest.env" <<'EOF'
CREATED_AT=2026-11-16T00:00:00Z
HOSTNAME=test
PROJECT=nextjs-nestjs
PG_DATABASE=deployer
PG_USER=deployer
PG_DUMP=postgres-deployer.dump
PG_IMAGE=postgres:16-alpine
PG_VOLUME=deployer_postgres_data
VOLUMES=
EOF
(cd "$legacy" && sha256sum ./*.dump manifest.env >SHA256SUMS)
expect_exit 0 "restore --verify-only accepts a legacy single-database snapshot" \
    "${SCRIPT_DIR}/restore.sh" "$legacy" --verify-only

expect_exit 0 "restore --help exits 0" \
    "${SCRIPT_DIR}/restore.sh" --help
if grep -q -- '--stop' < <("${SCRIPT_DIR}/restore.sh" --help); then
    ok "restore --stop is documented"
else
    bad "restore --stop is missing from the help"
fi
if grep -q -- '--allow-partial' < <("${SCRIPT_DIR}/backup.sh" --help); then
    ok "backup advertises --allow-partial for a knowingly incomplete snapshot"
else
    bad "backup --allow-partial is missing from the help"
fi
expect_exit 1 "restore refuses without --yes" \
    "${SCRIPT_DIR}/restore.sh" "$snapshot"

printf 'tampered' >>"${snapshot}/postgres-deployer.dump"
expect_exit 1 "restore refuses a checksum mismatch" \
    "${SCRIPT_DIR}/restore.sh" "$snapshot" --verify-only

expect_exit 1 "installer rejects unknown flags" \
    "${SCRIPT_DIR}/install.sh" --nonsense
expect_exit 1 "installer reserves --join for OPS-007" \
    "${SCRIPT_DIR}/install.sh" --join

# ── release bootstrap (OPS-006) ────────────────────────────────────────────
expect_exit 1 "bootstrap requires a release URL" \
    "${SCRIPT_DIR}/bootstrap.sh"
expect_exit 1 "bootstrap rejects unknown flags" \
    "${SCRIPT_DIR}/bootstrap.sh" --nope

release_src="${WORK}/release-src"
mkdir -p "${release_src}/scripts"
printf '#!/bin/sh\necho installer\n' >"${release_src}/scripts/install.sh"
tar -czf "${WORK}/release.tar.gz" -C "$release_src" .
(cd "$WORK" && sha256sum release.tar.gz >release.tar.gz.sha256)

if "${SCRIPT_DIR}/bootstrap.sh" --release "file://${WORK}/release.tar.gz" \
    --no-exec --dir "${WORK}/out" >/dev/null 2>&1 &&
    [ -f "${WORK}/out/scripts/install.sh" ]; then
    ok "bootstrap verifies and extracts a release archive"
else
    bad "bootstrap verifies and extracts a release archive"
fi

printf 'tampered' >>"${WORK}/release.tar.gz"
expect_exit 1 "bootstrap refuses a checksum mismatch" \
    "${SCRIPT_DIR}/bootstrap.sh" --release "file://${WORK}/release.tar.gz" --no-exec

cp "${WORK}/release.tar.gz" "${WORK}/nosum.tar.gz" 2>/dev/null || true
expect_exit 1 "bootstrap refuses an archive without a checksum" \
    "${SCRIPT_DIR}/bootstrap.sh" --release "file://${WORK}/nosum.tar.gz" --no-exec

# ── backup scheduler (OPS-013) ──────────────────────────────────────────────
if grep -q 'OnCalendar=.*03:30:00' < <("${SCRIPT_DIR}/backup-schedule.sh" print); then
    ok "scheduler print emits a timer"
else
    bad "scheduler print emits a timer"
fi
expect_exit 1 "scheduler rejects an unknown command" \
    "${SCRIPT_DIR}/backup-schedule.sh" nope
expect_exit 1 "scheduler rejects a non-numeric --keep" \
    "${SCRIPT_DIR}/backup-schedule.sh" print --keep nope

# ── prod-handover E2E (SETUP-037) ──────────────────────────────────────────
expect_exit 0 "e2e --help exits 0" "${SCRIPT_DIR}/e2e/prod-handover.sh" --help
expect_exit 0 "e2e skips when E2E_SKIP=1" \
    env E2E_SKIP=1 "${SCRIPT_DIR}/e2e/prod-handover.sh"

if docker info >/dev/null 2>&1; then
    env_existed=0
    [ -e "${SCRIPT_DIR}/../.env" ] && env_existed=1
    if "${SCRIPT_DIR}/install.sh" --dry-run --project phase1-test >/dev/null 2>&1; then
        ok "installer --dry-run completes"
    else
        bad "installer --dry-run completes"
    fi
    if [ "$env_existed" -eq 0 ] && [ -e "${SCRIPT_DIR}/../.env" ]; then
        bad "installer dry-run wrote .env"
    else
        ok "installer dry-run writes no state"
    fi

    # A second run must keep the generated secrets: rotation would make every
    # sealed value unreadable. `--check` exercises the .env path without `up`.
    check_env="${WORK}/check.env"
    if "${SCRIPT_DIR}/install.sh" --check --env-file "$check_env" >/dev/null 2>&1; then
        first=$(sha256sum "$check_env" | awk '{print $1}')
        if "${SCRIPT_DIR}/install.sh" --check --env-file "$check_env" >/dev/null 2>&1; then
            second=$(sha256sum "$check_env" | awk '{print $1}')
            if [ "$first" = "$second" ]; then
                ok "installer re-run keeps .env byte-identical (idempotent)"
            else
                bad "installer re-run changed .env"
            fi
        else
            bad "installer --check fails on an existing .env"
        fi
    else
        bad "installer --check completes"
    fi
else
    printf 'skip installer --dry-run (no docker daemon)\n'
fi

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
