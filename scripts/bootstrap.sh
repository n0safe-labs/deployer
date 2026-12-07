#!/usr/bin/env bash
# =====================================================================
# Release bootstrap for the Deployer installer (OPS-006).
#
# The one-liner a release host can serve:
#
#   curl -fsSL https://<release host>/deployer-<version>.tar.gz.sha256 -o /tmp/x
#   # …or simply:
#   curl -fsSL https://<release host>/bootstrap.sh | \
#       sh -s -- --release https://<release host>/deployer-<version>.tar.gz
#
# It downloads the release archive, verifies its SHA-256, extracts it and
# execs the archive's own `scripts/install.sh` with the arguments after `--`.
# The archive is the unit of trust: nothing is installed from the checkout,
# and a missing or mismatched checksum aborts before anything runs.
#
# There is no release host today (OPS-004 is partial), so `--release` is
# required rather than defaulted. Once a host exists, its archive URL is the
# only default to add here.
#
# REFUSES: http:// (use --allow-insecure for a trusted mirror), a URL without
# a checksum, and an archive that does not contain `scripts/install.sh`.
# =====================================================================
set -euo pipefail

RELEASE_URL=${DEPLOYER_RELEASE_URL:-}
CHECKSUM=""
DEST=""
NO_EXEC=0
ALLOW_INSECURE=0
FORWARD=()

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
die() {
    printf '\033[1;31merror\033[0m %s\n' "$*" >&2
    exit 1
}

usage() {
    cat <<'EOF'
Deployer release bootstrap

Usage: scripts/bootstrap.sh --release URL [options] [-- INSTALLER ARGS...]

Options:
  --release URL      release archive (.tar.gz). REQUIRED; also DEPLOYER_RELEASE_URL
  --sha256 HEX|URL   expected digest, or a URL to a one-line digest file
                     (default: <release URL>.sha256)
  --dir PATH         extract here and keep it (default: a temp dir, removed on exit)
  --no-exec          verify and extract, then stop (tests and CI)
  --allow-insecure   accept an http:// release URL (only for a trusted mirror)
  -h, --help         this text

The archive must contain `scripts/install.sh`. Arguments after `--` are passed
to it, so `scripts/bootstrap.sh --release URL -- --check` validates a host
without changing it. Checksums are never optional: an archive without one is
refused.
EOF
}

while [ "$#" -gt 0 ]; do
    case "$1" in
        --release) RELEASE_URL=${2:?"--release needs a value"}; shift 2 ;;
        --release=*) RELEASE_URL=${1#*=}; shift ;;
        --sha256) CHECKSUM=${2:?"--sha256 needs a value"}; shift 2 ;;
        --sha256=*) CHECKSUM=${1#*=}; shift ;;
        --dir) DEST=${2:?"--dir needs a value"}; shift 2 ;;
        --dir=*) DEST=${1#*=}; shift ;;
        --no-exec) NO_EXEC=1; shift ;;
        --allow-insecure) ALLOW_INSECURE=1; shift ;;
        -h | --help) usage; exit 0 ;;
        --) shift; FORWARD=("$@"); break ;;
        *) die "unknown argument: $1 (try --help)" ;;
    esac
done

[ -n "$RELEASE_URL" ] ||
    die "no release URL (pass --release URL or set DEPLOYER_RELEASE_URL)"

case "$RELEASE_URL" in
    https://* | file://*) ;;
    http://*)
        [ "$ALLOW_INSECURE" -eq 1 ] ||
            die "refusing an http:// release URL; use --allow-insecure for a trusted mirror"
        ;;
    *) die "unsupported release URL scheme: ${RELEASE_URL}" ;;
esac

download() {
    if command -v curl >/dev/null 2>&1; then
        curl -fsSL --retry 3 --retry-delay 2 "$1" -o "$2"
    elif command -v wget >/dev/null 2>&1; then
        wget -q -O "$2" "$1"
    else
        die "curl or wget is required"
    fi
    # Some curl builds return 0 for a missing file:// URL after --retry (measured
    # on macOS curl 8.14). The output file, not the exit code, is the proof.
    [ -s "$2" ]
}

sha256_of() {
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum "$1" | awk '{print $1}'
    elif command -v shasum >/dev/null 2>&1; then
        shasum -a 256 "$1" | awk '{print $1}'
    else
        die "sha256sum or shasum is required"
    fi
}

WORK=$(mktemp -d)
cleanup() { rm -rf "$WORK"; }
trap cleanup EXIT

ARCHIVE="${WORK}/release.tar.gz"
log "Downloading ${RELEASE_URL}"
download "$RELEASE_URL" "$ARCHIVE" ||
    die "could not download ${RELEASE_URL} (and its checksum is mandatory)"

if [ -z "$CHECKSUM" ]; then
    CHECKSUM_URL="${RELEASE_URL}.sha256"
    log "Downloading ${CHECKSUM_URL}"
    download "$CHECKSUM_URL" "${WORK}/release.sha256" ||
        die "no checksum at ${CHECKSUM_URL}; an archive without a digest is refused"
    CHECKSUM=$(awk 'NR == 1 {print $1}' "${WORK}/release.sha256")
fi
case "$CHECKSUM" in
    *[!0-9a-fA-F]* | '') die "not a SHA-256 digest: ${CHECKSUM}" ;;
esac
[ "${#CHECKSUM}" -eq 64 ] ||
    die "checksum must be 64 hex characters (got ${#CHECKSUM})"

ACTUAL=$(sha256_of "$ARCHIVE")
if [ "${ACTUAL,,}" != "${CHECKSUM,,}" ]; then
    die "checksum mismatch for ${RELEASE_URL}
  expected ${CHECKSUM}
  actual   ${ACTUAL}
The archive was not installed."
fi
log "Checksum verified"

EXTRACT_DIR=${DEST:-${WORK}/release}
mkdir -p "$EXTRACT_DIR"
# GNU/bsd tar accept `--no-same-owner`; busybox tar does not, so fall back to a
# plain extract (a non-root run never takes ownership from the archive anyway).
tar -xzf "$ARCHIVE" -C "$EXTRACT_DIR" --no-same-owner 2>/dev/null ||
    tar -xzf "$ARCHIVE" -C "$EXTRACT_DIR"

if [ -f "${EXTRACT_DIR}/scripts/install.sh" ]; then
    ROOT="$EXTRACT_DIR"
else
    shopt -s nullglob
    candidates=("${EXTRACT_DIR}"/*/scripts/install.sh)
    shopt -u nullglob
    [ "${#candidates[@]}" -eq 1 ] ||
        die "the archive does not contain exactly one scripts/install.sh"
    ROOT=${candidates[0]%/scripts/install.sh}
fi

log "Release extracted to ${ROOT}"
if [ "$NO_EXEC" -eq 1 ]; then
    log "Stopping before the installer (--no-exec)"
    printf '%s\n' "$ROOT"
    exit 0
fi

exec "${ROOT}/scripts/install.sh" "${FORWARD[@]}"
