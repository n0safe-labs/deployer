import { Duration, Effect, Exit, Schedule, Stream } from 'effect'

export interface LiveSnapshotOptions {
    /**
     * How often the server re-evaluates the snapshot.
     *
     * This is the value the CLIENT used to poll at. It stays on the server so one
     * stream serves every subscriber with one evaluation, and because a snapshot
     * endpoint has no domain event to hang the update off (a metrics rollup is
     * computed, not appended).
     */
    intervalMs: number
    /** Skip the immediate evaluation and wait one interval. Default: emit at once. */
    skipInitial?: boolean
    /** Structural equality for "did it change?"; default is JSON comparison. */
    equals?: (left: unknown, right: unknown) => boolean
}

/**
 * Turn "evaluate this" into "emit it whenever it changes".
 *
 * ── WHY: POLLING LIVES ON THE SERVER, NOT IN EVERY TAB ─────────────────────────
 * The dashboard used to poll these endpoints with `refetchInterval` — 10 s, 15 s,
 * 30 s, 60 s per open tab, whether or not anything had changed. A stream
 * re-evaluates ONCE for all subscribers, pushes ONLY when the payload
 * differs, and stops the moment the last subscriber disconnects.
 *
 * ── WHY A SCHEDULE, NOT A TIMER AND `switchMap` ────────────────────────────────
 * `Stream.fromEffectSchedule` owns the interval, so the evaluation cannot overlap its
 * own next tick — the same "degrade to as fast as it completes, never queue" the old
 * `switchMap` gave — and an interrupted subscriber stops polling instead of leaving a
 * timer behind. Taking the `Effect` (not a Promise) is what keeps the caller's `R`
 * discharged by the caller: the previous signature forced `Effect.runPromise` at every
 * call site, which is the bridge this removes.
 *
 * ── FAILURES DO NOT KILL THE STREAM ────────────────────────────────────────────
 * `Effect.exit` folds a failure — typed or a defect — into an exit, which is dropped
 * and retried on the next tick: the last good snapshot stays on screen, which is what
 * a dashboard should do when a single query blips. The client's query stays pending
 * until the first success, so a persistent failure is visible as "no data", not as a
 * stale lie.
 */
export function liveSnapshot<T>(
    evaluate: Effect.Effect<T, unknown>,
    options: LiveSnapshotOptions
): Stream.Stream<T> {
    const intervalMs = Math.max(250, Math.trunc(options.intervalMs))
    // Typed as `(T, T)`, not `(unknown, unknown)`: the change comparison is per element,
    // and an untyped predicate makes `changesWith` widen the stream to `unknown`.
    const equals: (left: T, right: T) => boolean =
        options.equals ??
        ((left: T, right: T) => JSON.stringify(left) === JSON.stringify(right))

    const sampled: Stream.Stream<Exit.Exit<T, unknown>> =
        Stream.fromEffectSchedule(
            Effect.exit(evaluate),
            Schedule.spaced(Duration.millis(intervalMs))
        )
    const ticks = options.skipInitial ? sampled.pipe(Stream.drop(1)) : sampled

    return ticks.pipe(
        // An explicit guard: `Exit.isSuccess` is generic, and a generic predicate does
        // not narrow the element type for the `map` below.
        Stream.filter((exit): exit is Exit.Success<T, unknown> =>
            Exit.isSuccess(exit)
        ),
        Stream.map((exit) => exit.value),
        Stream.changesWith(equals)
    )
}
