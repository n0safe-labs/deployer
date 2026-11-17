import { Cause, Data, Duration, Effect, Exit, Fiber, Schedule } from 'effect'

/** The lease was lost (another worker owns the job, or it was cancelled): the work stops and writes nothing. */
export class LeaseLost extends Data.TaggedError('LeaseLost')<{
    readonly jobId: string
}> {}

/** What a job runner needs from the queue. Every write is guarded by the lock token, so a stale holder gets `false`. */
export type JobRunnerQueue<
    Job,
    Claimed extends { readonly id: string },
    Result,
    Failure,
> = {
    /** Claims `job` for this worker; null when it is gone, taken or not yet due. */
    readonly claim: (job: Job) => Effect.Effect<Claimed | null, unknown>
    /** Renews the lease; false when the worker no longer holds the job. */
    readonly heartbeat: (claimed: Claimed) => Effect.Effect<boolean, unknown>
    /** Writes the success; false when the lease was lost in the meantime. */
    readonly complete: (
        claimed: Claimed,
        result: Result
    ) => Effect.Effect<boolean, unknown>
    /** Writes the failure (retry or dead-letter, the queue decides); false when the lease was lost. */
    readonly fail: (
        claimed: Claimed,
        failure: Failure
    ) => Effect.Effect<boolean, unknown>
}

export type JobOutcome =
    | 'skipped'
    | 'completed'
    | 'failed'
    /** Cancelled on request: the canceller wrote the terminal state, so the runner writes nothing. */
    | 'cancelled'
    /** The lease was lost, or the process is shutting down: nothing is written and the lease expiry returns the job. */
    | 'abandoned'

export type JobRunnerOptions = {
    /** Heartbeat cadence; the lease must be longer than this. */
    readonly heartbeatEvery: Duration.Input
    readonly warn: (message: string) => void
}

/**
 * Runs queue jobs as fibers: one fiber per job, a heartbeat beside it, and a single terminal write.
 *
 *  - The job's own work runs RACED against the heartbeat: a heartbeat that finds the lease gone ends the
 *    race, which interrupts the work, so a worker that lost its job stops working on it.
 *  - `cancel(jobId)` interrupts that fiber. The scope around the work releases everything it acquired,
 *    which is how a scoped child process (`CommandRunner`) or an abortable request is killed.
 *  - Success and failure are written once, with the lock token. A cancel clears the token first, so a
 *    completion racing a cancel loses the write instead of overwriting `cancelled`.
 *
 * The queue side and the cadence are constructor arguments: the worker builds one runner beside the
 * job's state, and a spec builds its own.
 */
export class JobRunner<
    Job extends { readonly id: string },
    Claimed extends { readonly id: string },
    Result,
    Failure,
> {
    private readonly running = new Map<string, Fiber.Fiber<unknown, unknown>>()
    private readonly cancelRequested = new Set<string>()

    constructor(
        private readonly queue: JobRunnerQueue<Job, Claimed, Result, Failure>,
        private readonly options: JobRunnerOptions
    ) {}

    private heartbeatLoop(claimed: Claimed): Effect.Effect<never, LeaseLost> {
        return Effect.gen({ self: this }, function* () {
            const held = yield* this.queue.heartbeat(claimed).pipe(
                Effect.catch((error: unknown) =>
                    Effect.sync(() => {
                        this.options.warn(
                            `Heartbeat failed for job '${claimed.id}': ${error instanceof Error ? error.message : String(error)}`
                        )
                        return true
                    })
                )
            )
            if (!held) return yield* new LeaseLost({ jobId: claimed.id })
        }).pipe(
            Effect.repeat(Schedule.spaced(this.options.heartbeatEvery)),
            Effect.andThen(Effect.never)
        )
    }

    private write(
        label: string,
        claimed: Claimed,
        attempt: Effect.Effect<boolean, unknown>
    ): Effect.Effect<boolean> {
        return attempt.pipe(
            Effect.catch((error: unknown) =>
                Effect.sync(() => {
                    this.options.warn(
                        `Writing ${label} for job '${claimed.id}' failed: ${error instanceof Error ? error.message : String(error)}`
                    )
                    return false
                })
            )
        )
    }

    run<E extends Failure>(
        job: Job,
        execute: (claimed: Claimed) => Effect.Effect<Result, E>
    ): Effect.Effect<JobOutcome> {
        return Effect.gen({ self: this }, function* () {
            // A cancel that arrived between the announcement and the claim marks the job;
            // it must never start the work at all.
            if (this.cancelRequested.delete(job.id)) return 'cancelled' as const
            const claimed = yield* this.queue.claim(job).pipe(
                Effect.catch((error: unknown) =>
                    Effect.sync(() => {
                        this.options.warn(
                            `Claiming job '${job.id}' failed: ${error instanceof Error ? error.message : String(error)}`
                        )
                        return null
                    })
                )
            )
            if (claimed === null) return 'skipped' as const

            const fiber = yield* Effect.forkChild(
                Effect.raceFirst(execute(claimed), this.heartbeatLoop(claimed))
            )
            this.running.set(claimed.id, fiber)
            // The cancel may have landed between the claim and this registration; now that
            // the fiber is addressable, honour it instead of letting the work run on.
            if (this.cancelRequested.delete(claimed.id))
                yield* Fiber.interrupt(fiber)
            const exit = yield* Effect.exit(Fiber.join(fiber)).pipe(
                // Also on shutdown: interrupting this run must not leave the job listed as running.
                Effect.ensuring(
                    Effect.sync(() => {
                        this.running.delete(claimed.id)
                    })
                )
            )
            const cancelled = this.cancelRequested.delete(claimed.id)

            if (Exit.isSuccess(exit)) {
                const recorded = yield* Effect.exit(
                    this.queue.complete(claimed, exit.value)
                )
                if (Exit.isSuccess(recorded)) {
                    if (!recorded.value)
                        this.options.warn(
                            `Job '${claimed.id}' finished but its lease was gone; the result was not recorded`
                        )
                    return recorded.value
                        ? ('completed' as const)
                        : ('abandoned' as const)
                }
                // Recording the result failed: the deployment did not finish cleanly, so the job fails with that error.
                const completionFailure = Cause.findErrorOption(recorded.cause)
                yield* this.write(
                    'failure',
                    claimed,
                    this.queue.fail(
                        claimed,
                        (completionFailure._tag === 'Some'
                            ? completionFailure.value
                            : Cause.squash(recorded.cause)) as Failure
                    )
                )
                return 'failed' as const
            }

            if (cancelled) return 'cancelled' as const

            const failure = Cause.findErrorOption(exit.cause)
            if (failure._tag === 'Some') {
                if (failure.value instanceof LeaseLost)
                    return 'abandoned' as const
                yield* this.write(
                    'failure',
                    claimed,
                    this.queue.fail(claimed, failure.value)
                )
                return 'failed' as const
            }
            if (Cause.hasInterruptsOnly(exit.cause)) return 'abandoned' as const

            // A defect (a bug, not a failed deployment): record it as a failure so the job does not hang.
            yield* this.write(
                'failure',
                claimed,
                this.queue.fail(claimed, Cause.squash(exit.cause) as Failure)
            )
            return 'failed' as const
        })
    }

    /** Interrupts the job's fiber. Resolves to whether a job by that id was running here. */
    cancel(jobId: string): Effect.Effect<boolean> {
        return Effect.gen({ self: this }, function* () {
            // Mark first: a job announced but not yet claimed must not start either.
            this.cancelRequested.add(jobId)
            const fiber = this.running.get(jobId)
            if (fiber === undefined) return false
            yield* Fiber.interrupt(fiber)
            return true
        })
    }

    /** Ids of the jobs executing right now. */
    runningJobIds(): string[] {
        return [...this.running.keys()]
    }
}
