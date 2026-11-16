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

for script in install.sh backup.sh restore.sh pin-postgres-placement.sh; do
    if bash -n "${SCRIPT_DIR}/${script}"; then ok "syntax ${script}"; else bad "syntax ${script}"; fi
done

# A synthetic snapshot exercises checksum + manifest parsing without Docker.
snapshot="${WORK}/snapshot"
mkdir -p "$snapshot"
printf 'not-a-real-dump' >"${snapshot}/postgres-deployer.dump"
cat >"${snapshot}/manifest.env" <<'EOF'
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
(cd "$snapshot" && sha256sum ./*.dump manifest.env >SHA256SUMS)

expect_exit 0 "restore --verify-only accepts a valid snapshot" \
    "${SCRIPT_DIR}/restore.sh" "$snapshot" --verify-only
expect_exit 1 "restore refuses without --yes" \
    "${SCRIPT_DIR}/restore.sh" "$snapshot"

printf 'tampered' >>"${snapshot}/postgres-deployer.dump"
expect_exit 1 "restore refuses a checksum mismatch" \
    "${SCRIPT_DIR}/restore.sh" "$snapshot" --verify-only

expect_exit 1 "installer rejects unknown flags" \
    "${SCRIPT_DIR}/install.sh" --nonsense
expect_exit 1 "installer reserves --join for OPS-007" \
    "${SCRIPT_DIR}/install.sh" --join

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
else
    printf 'skip installer --dry-run (no docker daemon)\n'
fi

printf '\n%s passed, %s failed\n' "$pass" "$fail"
[ "$fail" -eq 0 ]
