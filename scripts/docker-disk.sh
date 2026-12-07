#!/usr/bin/env bash
# Report Docker disk usage, or cap the build cache.
#
# The dev stack builds one shared workspace layer, but BuildKit still retains
# old cache records from previous recipes. On a small Colima/VM disk this is the
# difference between a working stack and a full disk, so the policy is explicit:
#
#   bun run docker:disk           report (read-only)
#   bun run docker:cleanup:cache  cap the build cache (safe; keeps images/volumes)
#   bun run docker:cleanup:hard   also remove unused images older than 7 days
#
# Never prunes volumes: `dep_output_dev`, `dep_builder_turbo_cache_dev` and the
# database data are volumes, not build cache. Remove those deliberately.
set -euo pipefail

MODE="${1:-report}"
CACHE_MAX="${DOCKER_BUILD_CACHE_MAX:-6GB}"
MIN_FREE="${DOCKER_MIN_FREE_SPACE:-8GB}"
CACHE_MOUNT_MAX="${DOCKER_CACHE_MOUNT_MAX:-3GB}"

report() {
    echo "== docker system df =="
    docker system df -v 2>/dev/null || echo "(docker system df unavailable)"
    echo
    echo "== buildx cache =="
    docker buildx du 2>/dev/null || echo "(docker buildx du unavailable)"
    echo
    echo "== builders =="
    docker buildx ls 2>/dev/null || echo "(docker buildx ls unavailable)"
    echo
    if command -v colima >/dev/null 2>&1; then
        echo "== colima =="
        colima list 2>/dev/null || true
    fi
}

prune_safe() {
    echo "Capping regular build cache at ${CACHE_MAX} (target free space ${MIN_FREE})."
    # buildx 0.39 flags: --max-used-space, --min-free-space, --reserved-space.
    # The filters keep the cache-mount policy separate: `type=regular` is the
    # per-image install/source layers, `type=exec.cachemount` is the bun download
    # cache and the Turbo bakes, which must NOT be evicted with the big layers.
    # `--all` is deliberately absent: it also drops internal/frontend images.
    docker buildx prune -f \
        --filter "type=regular" \
        --max-used-space "${CACHE_MAX}" \
        --min-free-space "${MIN_FREE}" || true
    docker buildx prune -f \
        --filter "type=exec.cachemount" \
        --max-used-space "${CACHE_MOUNT_MAX}" || true

    # Dangling images only. Tagged dev images are kept: they are cheap metadata
    # once their rootfs layer is shared, and a missing tag makes the next
    # `compose up` rebuild against a cold cache.
    docker image prune -f || true

    echo
    echo "Done. Volumes were NOT touched."
    report
}

prune_hard() {
    echo "Aggressive mode: removing ALL build cache and unused images older than 7 days."
    docker buildx prune -af || true
    docker image prune -af --filter "until=168h" || true
    docker container prune -f || true

    echo
    echo "Done. Volumes were NOT touched."
    report
}

case "${MODE}" in
    report) report ;;
    prune)
        if [ "${2:-}" = "--hard" ]; then prune_hard; else prune_safe; fi
        ;;
    *)
        echo "usage: $0 [report|prune [--hard]]" >&2
        exit 2
        ;;
esac
