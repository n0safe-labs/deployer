import { readFile } from 'node:fs/promises'

import { Context, Effect } from 'effect'

import { indicatorFor, type HealthIndicatorShape } from './indicator-result'

import type { IndicatorResult } from '../types'

/** Container RSS ratio at or above which the indicator counts a pressure sample. Also reported in detail as `threshold`. */
const HEAP_DOWN_RATIO = 0.95

/**
 * Consecutive over-threshold samples before the indicator reports down.
 *
 * A single sample at 96% is a garbage-collection spike, not an imminent OOM: the
 * first version reported every spike and produced the recurring `service.down
 * (memory)` lines that made the alert worthless. Three passes (45 s on the
 * registry's cadence) is longer than a GC cycle and still short enough to page
 * before the process actually dies.
 */
const HEAP_DOWN_CONSECUTIVE_SAMPLES = 3

/**
 * Process memory — a REAL reading, with a threshold that means something.
 *
 * ── WHY HEAP RATIO AND NOT ABSOLUTE BYTES ───────────────────────────────────
 * "2 GB used" is neither a problem nor a verdict — it depends on the ceiling.
 * The ratio of used to total heap is what predicts an OOM, and it stays
 * meaningful when a container's memory limit changes.
 *
 * The ceiling is read from the cgroup when one exists, because
 * `process.memoryUsage().heapTotal` is V8's heap, not the container's limit: a
 * process can sit at 40% of V8's heap and 99% of its cgroup budget. Where no
 * cgroup is readable (a developer's machine) the V8 figure is only reported as
 * detail and the check stays informational rather than inventing a limit or
 * reporting down from an unstable heap ratio (Bun can report heapTotal below
 * heapUsed, e.g. 148 MB used / 140 MB total).
 *
 * `rss` is reported alongside, because RSS growing while the heap does not is a
 * real and different failure (off-heap buffers, native leaks). Only the RSS /
 * container-limit ratio can drive `down`.
 */
export class MemoryHealthIndicator extends Context.Service<
    MemoryHealthIndicator,
    HealthIndicatorShape
>()('shared/health/MemoryHealthIndicator') {
    static readonly NAME = 'memory'

    static readonly live = class MemoryHealthIndicatorImpl implements HealthIndicatorShape {
        /** Consecutive samples where RSS / container limit is at or above `HEAP_DOWN_RATIO`; any healthy sample clears it. */
        private overThresholdSamples = 0

        constructor(
            /** Injectable so a spec can drive the threshold without depending on this worker's heap. */
            private readonly usage: () => NodeJS.MemoryUsage = () =>
                process.memoryUsage(),
            private readonly readLimit: () => Promise<
                number | undefined
            > = readCgroupLimitBytes
        ) {}

        check(): Effect.Effect<IndicatorResult> {
            return Effect.gen({ self: this }, function* () {
                const check = indicatorFor(MemoryHealthIndicator.NAME)

                const usage = this.usage()
                const ratio =
                    usage.heapTotal === 0 ? 0 : usage.heapUsed / usage.heapTotal
                const readLimit = yield* Effect.promise(() =>
                    this.readLimit()
                )
                const containerLimit =
                    readLimit !== undefined &&
                    Number.isFinite(readLimit) &&
                    readLimit > 0
                        ? readLimit
                        : undefined
                const containerRatio =
                    containerLimit === undefined
                        ? undefined
                        : usage.rss / containerLimit

                const overThreshold =
                    containerRatio !== undefined &&
                    containerRatio >= HEAP_DOWN_RATIO
                this.overThresholdSamples = overThreshold
                    ? this.overThresholdSamples + 1
                    : 0

                const detail = {
                    threshold: HEAP_DOWN_RATIO,
                    heapUsedMb: bytesToMb(usage.heapUsed),
                    heapTotalMb: bytesToMb(usage.heapTotal),
                    rssMb: bytesToMb(usage.rss),
                    heapRatio: Number(ratio.toFixed(3)),
                    consecutiveOverThreshold: this.overThresholdSamples,
                    ...(containerLimit === undefined
                        ? {}
                        : {
                              containerLimitMb: bytesToMb(containerLimit),
                              containerRatio: Number(
                                  (containerRatio ?? 0).toFixed(3)
                              ),
                          }),
                }

                // Down only on a REAL ceiling: without a readable cgroup limit the check is
                // informational, because heapTotal/heapUsed is not a reliable memory limit
                // (Bun reports heapTotal < heapUsed). With a limit, require the pressure to
                // hold for several passes; a single GC spike is detail, not an outage.
                if (
                    containerRatio !== undefined &&
                    this.overThresholdSamples >= HEAP_DOWN_CONSECUTIVE_SAMPLES
                ) {
                    return check.down({
                        message: `container/RSS ratio is at ${String(Math.round(containerRatio * 100))}% (threshold ${String(Math.round(HEAP_DOWN_RATIO * 100))}%) for ${String(this.overThresholdSamples)} consecutive samples — heap ratio ${String(Math.round(ratio * 100))}% — out of memory imminent`,
                        ...detail,
                    })
                }
                return check.up(detail)
            })
        }
    }
}

/**
 * The container's memory ceiling, when this process runs in one.
 *
 * Two cgroup layouts are read because the platform runs on Docker 27 (cgroup v2,
 * `memory.max`) while older hosts use v1 (`memory/memory.limit_in_bytes`); a
 * single-path read silently reports "no limit" on half the machines.
 */
async function readCgroupLimitBytes(): Promise<number | undefined> {
    const candidates = [
        '/sys/fs/cgroup/memory.max', // cgroup v2
        '/sys/fs/cgroup/memory/memory.limit_in_bytes', // cgroup v1
    ]

    for (const path of candidates) {
        let raw: string
        try {
            raw = await readFile(path, 'utf8')
        } catch {
            continue
        }

        const value = Number(raw.trim())
        // cgroup v1 uses a huge sentinel for "no limit" — treat it as absent rather
        // than reporting a nine-exabyte ceiling.
        if (
            !Number.isFinite(value) ||
            value <= 0 ||
            value > Number.MAX_SAFE_INTEGER
        )
            continue
        return value
    }
    return undefined
}

function bytesToMb(bytes: number): number {
    return Math.round(bytes / 1024 / 1024)
}
