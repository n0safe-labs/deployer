/**
 * The streams over a container's logs and processes. Logs follow the engine's own follow stream, so a line is
 * delivered when Docker writes it instead of on a snapshot interval; process snapshots (there is no engine stream for
 * `top`) keep an Effect `Schedule`, and process logs use one snapshot only to learn whether the container logs pids.
 * The rules are tested with fake follow streams and collectors, and no engine.
 *
 * ── WHY STREAMS AND NOT OBSERVABLES ─────────────────────────────────────────
 * A procedure's `.effect()` handler may return a `Stream` and the boundary converts it once; an `Observable` it cannot
 * carry, so an RxJS stream here forced the controller to keep `.handler()` and lose the contract's output check.
 * `Stream.fromEffectSchedule` is also the honest shape for a poll: the schedule owns the interval, so an interrupted
 * subscriber stops polling instead of leaving a `setInterval` behind.
 */
import { Duration, Effect, Schedule, Stream } from 'effect'

import type { DockerContainerLogEntry } from '@deployer/contracts-entities'

import { logMatchesProcess } from '../container-runtime-helpers/container-runtime-helpers'

export const DEFAULT_REFRESH_INTERVAL_MS = 1_000
export const DEFAULT_LOG_TAIL = 300
const MAX_SEEN_LOG_KEYS = 3_000

/** A one-shot read of recent lines, used only to decide whether a container logs pids. Never polled. */
export type LogsCollector = (
    tail: number,
    sinceSeconds: number | undefined,
    untilSeconds: number | undefined
) => Promise<DockerContainerLogEntry[]>

/**
 * The engine's live follow stream for one container, already decoded into entries.
 *
 * The catcher of a `logs.stream` failure belongs to the caller's engine: this type only promises lines as they
 * arrive and that stopping the stream releases the connection.
 */
export type LogsFollower = (options: {
    readonly tail: number
    readonly sinceSeconds: number | undefined
    readonly untilSeconds: number | undefined
}) => Stream.Stream<DockerContainerLogEntry, unknown>

export type LogsStreamOptions = {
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
 * The container's logs as Docker writes them, de-duplicated so a re-delivered line is emitted once.
 *
 * ── WHY A FRESH DEDUPER PER SUBSCRIPTION ────────────────────────────────────
 * `Stream.unwrap` allocates the deduper when the stream RUNS, not when it is described. Two subscribers therefore
 * each see every line; a captured deduper would let the first subscriber consume lines the second had not seen.
 */
export function streamLogs(
    follow: LogsFollower,
    options: LogsStreamOptions
): Stream.Stream<DockerContainerLogEntry, unknown> {
    const tail = options.tail ?? DEFAULT_LOG_TAIL

    return Stream.unwrap(
        Effect.sync(createLogDeduper).pipe(
            Effect.map((dedupe) =>
                follow({
                    tail,
                    sinceSeconds: toSeconds(options.since),
                    untilSeconds: toSeconds(options.until),
                }).pipe(Stream.filter((entry) => dedupe([entry]).length > 0))
            )
        )
    )
}

/**
 * A poll of any snapshot on an interval, emitting each result (the first immediately). The engine has no follow
 * stream for `top`, so process snapshots keep an Effect schedule rather than a timer.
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
    follow: LogsFollower,
    input: {
        pid: number
        tail?: number | undefined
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

            const entries = streamLogs(follow, { tail: input.tail })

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
