/**
 * The polling streams over a container's logs and processes: one snapshot per interval, de-duplicated (logs) or
 * narrowed to a process (process logs). Built from snapshot collectors the Effect service provides, so the stream
 * rules are tested with fake collectors and no engine.
 *
 * ── WHY STREAMS AND NOT OBSERVABLES ─────────────────────────────────────────
 * A procedure's `.effect()` handler may return a `Stream` and the boundary converts it once; an `Observable` it cannot
 * carry, so an RxJS stream here forced the controller to keep `.handler()` and lose the contract's output check.
 * `Stream.fromEffectSchedule` is also the honest shape for a poll: the schedule owns the interval, so an interrupted
 * subscriber stops polling instead of leaving a `setInterval` behind.
 */
import { Chunk, Duration, Effect, Ref, Schedule, Stream } from 'effect'

import type { DockerContainerLogEntry } from '@deployer/contracts-entities'

import { logMatchesProcess } from './container-runtime-helpers'

export const DEFAULT_REFRESH_INTERVAL_MS = 1_000
export const DEFAULT_LOG_TAIL = 300
const MAX_SEEN_LOG_KEYS = 3_000

export type LogsCollector = (
    tail: number,
    sinceSeconds: number | undefined,
    untilSeconds: number | undefined
) => Promise<DockerContainerLogEntry[]>

export type LogsStreamOptions = {
    readonly refreshIntervalMs?: number | undefined
    readonly tail?: number | undefined
    readonly since?: Date | undefined
    readonly until?: Date | undefined
}

/**
 * Remembers the log lines it has seen (up to a cap) and returns only the new ones from each snapshot, so a line a
 * later snapshot repeats is emitted once.
 */
export function createLogDeduper(): (
    entries: readonly DockerContainerLogEntry[]
) => DockerContainerLogEntry[] {
    const seenKeys: string[] = []
    const seenSet = new Set<string>()

    return (entries) => {
        const fresh: DockerContainerLogEntry[] = []
        for (const entry of entries) {
            const seenKey = `${entry.timestamp}|${entry.stream}|${entry.message}`
            if (seenSet.has(seenKey)) continue

            seenSet.add(seenKey)
            seenKeys.push(seenKey)
            if (seenKeys.length > MAX_SEEN_LOG_KEYS) {
                const oldest = seenKeys.shift()
                if (oldest) seenSet.delete(oldest)
            }
            fresh.push(entry)
        }
        return fresh
    }
}

const toSeconds = (date: Date | undefined) =>
    date ? Math.max(0, Math.floor(date.getTime() / 1_000)) : undefined

/**
 * Logs seen so far are remembered (up to a cap) so a repeated snapshot line is emitted once; `since` follows the
 * newest line.
 *
 * ── WHY THE `since` CURSOR IS A `Ref` ───────────────────────────────────────
 * The poll body has to read the cursor it wrote on the PREVIOUS tick, and a stream is a fresh description per run —
 * a captured `let` would be shared across two concurrent subscribers and let one advance the other's cursor. The
 * `Ref` is allocated inside `Stream.unwrap`, so each subscription gets its own.
 */
export function streamLogs(
    collect: LogsCollector,
    options: LogsStreamOptions
): Stream.Stream<DockerContainerLogEntry, unknown> {
    const refreshIntervalMs =
        options.refreshIntervalMs ?? DEFAULT_REFRESH_INTERVAL_MS
    const tail = options.tail ?? DEFAULT_LOG_TAIL
    const untilSeconds = toSeconds(options.until)

    return Stream.unwrap(
        Effect.gen(function* () {
            const cursor = yield* Effect.acquireRelease(
                Effect.sync(() =>
                    Ref.make<number | undefined>(toSeconds(options.since))
                ),
                (ref) => Effect.sync(() => ref)
            ).pipe(
                Effect.flatten,
                Effect.map((ref) => ref)
            )
            const dedupe = createLogDeduper()

            const tick = Effect.gen(function* () {
                const since = yield* Ref.get(cursor)
                const entries = yield* Effect.promise(() =>
                    collect(tail, since, untilSeconds)
                )

                const fresh = dedupe(entries)
                const latestEntryTimestamp = entries
                    .map((entry) => Date.parse(entry.timestamp))
                    .filter((value) => Number.isFinite(value))
                    .sort((a, b) => b - a)[0]

                if (typeof latestEntryTimestamp === 'number') {
                    const candidateSince = Math.max(
                        0,
                        Math.floor(latestEntryTimestamp / 1_000) - 1
                    )
                    yield* Ref.update(cursor, (current) =>
                        typeof current === 'number'
                            ? Math.max(current, candidateSince)
                            : candidateSince
                    )
                }

                return Chunk.fromIterable(fresh)
            })

            return Stream.fromEffectSchedule(
                tick,
                Schedule.spaced(Duration.millis(refreshIntervalMs))
            ).pipe(Stream.flattenIterable)
        })
    )
}

/**
 * A poll of any snapshot on an interval, emitting each result (the first immediately).
 *
 * ── WHY THE SNAPSHOT IS AN EFFECT, NOT A PROMISE ────────────────────────────
 * The caller's snapshot already needs the Effect context (`DockerEngine`,
 * `DockerContainerOps`). Taking a Promise forced the caller to `runPromise` it against a
 * context it had just captured — a runtime bridge inside an Effect. Taking the Effect
 * keeps that context in the stream's own `R`, so the schedule provides it and
 * interruption reaches the snapshot.
 */
export function pollSnapshot<A, E, R>(
    snapshot: Effect.Effect<A, E, R>,
    refreshIntervalMs: number | undefined
): Stream.Stream<A, E, R> {
    return Stream.fromEffectSchedule(
        snapshot,
        Schedule.spaced(
            Duration.millis(refreshIntervalMs ?? DEFAULT_REFRESH_INTERVAL_MS)
        )
    )
}

/**
 * The logs of one process: when recent logs mention the pid, only lines mentioning it are streamed; when none do,
 * the whole stream is passed through (a container that does not log pids still shows something).
 */
export function streamProcessLogs(
    collect: LogsCollector,
    input: {
        pid: number
        tail?: number | undefined
        refreshIntervalMs?: number | undefined
    }
): Stream.Stream<DockerContainerLogEntry, unknown> {
    const pidNeedle = input.pid.toString()

    // The decision is made ONCE per subscription, before the live stream starts: it reads
    // a sample and then either narrows the stream or passes it through. `Stream.unwrap`
    // is what makes that sample part of the subscription rather than of construction.
    return Stream.unwrap(
        Effect.gen(function* () {
            const sampleEntries = yield* Effect.promise(() =>
                collect(
                    Math.min(input.tail ?? DEFAULT_LOG_TAIL, 200),
                    undefined,
                    undefined
                )
            )
            const hasPidCorrelatedEntries = sampleEntries.some((entry) =>
                logMatchesProcess(entry.message, pidNeedle)
            )

            const entries = streamLogs(collect, {
                tail: input.tail,
                refreshIntervalMs: input.refreshIntervalMs,
            })

            return hasPidCorrelatedEntries
                ? entries.pipe(
                      Stream.filter((entry) =>
                          logMatchesProcess(entry.message, pidNeedle)
                      )
                  )
                : entries
        })
    )
}
