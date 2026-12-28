import { Logger } from '@nestjs/common'
import { Deferred, Duration, Effect, Fiber, Schedule, Stream } from 'effect'

import type { LogDrainTestResult } from '@deployer/runtime-contracts'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { LogDrainBatcher } from './log-drain.batcher'
import { syntheticLogDrainRecord } from './log-drain.payloads'
import { LogDrainNotFoundError, redactLogLine } from './log-drain.rules'
import { LogDrainSender } from './log-drain.sender'

import type { LogDrainStoreShape } from './log-drain.repository'
import type {
    LogDrainBatch,
    LogDrainDestination,
    LogDrainRecord,
    LogDrainSenderResult,
} from './log-drain.types'

export type LogDrainSenderShape = {
    readonly send: (
        drain: LogDrainDestination,
        records: readonly LogDrainRecord[]
    ) => Promise<LogDrainSenderResult>
}

export type LogDrainQueueSnapshot = {
    readonly depth: number
    readonly capacity: number
    readonly dropped: number
}

export type LogDrainDispatcherShape = {
    readonly record: (record: LogDrainRecord) => void
    readonly snapshot: () => LogDrainQueueSnapshot
    readonly refresh: () => void
    readonly sendTest: (
        drainId: string
    ) => Effect.Effect<LogDrainTestResult, LogDrainNotFoundError | StorageFailure>
}

export type LogDrainDispatcherDeps = {
    readonly sender?: LogDrainSenderShape
    readonly now?: () => number
    readonly sleep?: (ms: number) => Effect.Effect<void>
    readonly tickMs?: number
    readonly cacheTtlMs?: number
    readonly maxQueueSize?: number
    readonly maxAttempts?: number
    readonly backoffBaseMs?: number
    readonly backoffMaxMs?: number
    readonly warn?: (message: string) => void
    /**
     * The cadence's ticks. Defaults to an Effect `Schedule.spaced`; a spec supplies a finite
     * or queue-backed stream so a flush can be observed without a real timer.
     */
    readonly ticks?: Stream.Stream<unknown>
    /**
     * Whether the in-memory dispatch loop runs. Defaults to true; the API
     * request-path records and the standalone runtime worker app/service both keep
     * it enabled so their batches are flushed. Callers may set it to false to
     * disable the loop.
     */
    readonly runTick?: boolean
}

const DEFAULT_TICK_MS = 500
const DEFAULT_CACHE_TTL_MS = 5_000
const DEFAULT_MAX_QUEUE = 5_000
const DEFAULT_MAX_ATTEMPTS = 4
const DEFAULT_BACKOFF_BASE_MS = 500
const DEFAULT_BACKOFF_MAX_MS = 30_000

type InFlightDelivery = {
    fiber: Fiber.Fiber<void> | null
}

/**
 * The in-process log-drain pipeline.
 *
 * ── WHY IT IS DETACHED FROM THE LOG WRITE ──────────────────────────────────
 * `record` only appends to a bounded array; it never awaits a network call and never
 * throws. The deployment repository calls it AFTER inserting the log row, so the row
 * is already durable and a drain outage cannot fail a deployment or roll back a log.
 *
 * ── BATCHING ───────────────────────────────────────────────────────────────
 * A destination flushes when its pending lines reach `batchSize` or when the oldest
 * pending line is `flushIntervalMs` old. Batches for one destination are chained, so
 * an unhealthy destination cannot start parallel retry storms against itself; other
 * destinations continue independently.
 *
 * ── RETRY / DEAD-LETTER ────────────────────────────────────────────────────
 * Each batch creates one delivery row before the first request and updates it on every
 * attempt. Failures retry with bounded exponential backoff (base × 2^attempt, capped).
 * After `maxAttempts` the row becomes `dead-letter`; the line has still been persisted
 * locally and no deployment is affected.
 */
export class LogDrainDispatcher implements LogDrainDispatcherShape {
    private readonly batcher: LogDrainBatcher
    private readonly sender: LogDrainSenderShape
    private readonly now: () => number
    private readonly sleep: (ms: number) => Effect.Effect<void>
    private readonly tickMs: number
    private readonly cacheTtlMs: number
    private readonly maxAttempts: number
    private readonly backoffBaseMs: number
    private readonly backoffMaxMs: number
    private readonly warn: (message: string) => void
    private readonly ticks: Stream.Stream<unknown>
    private readonly runTick: boolean
    private readonly logger = new Logger('LogDrainDispatcher')
    private readonly inFlight = new Map<string, InFlightDelivery>()
    private readonly maxQueueSize: number
    private tickFiber: Fiber.Fiber<void> | null = null
    private cached: LogDrainDestination[] | null = null
    private loadedAt = 0
    private destinationsAvailable = true
    private flushing: Deferred.Deferred<void> | null = null
    private stopped = false

    constructor(
        private readonly store: LogDrainStoreShape,
        deps: LogDrainDispatcherDeps = {}
    ) {
        this.maxQueueSize = deps.maxQueueSize ?? DEFAULT_MAX_QUEUE
        this.batcher = new LogDrainBatcher(this.maxQueueSize)
        this.sender = deps.sender ?? new LogDrainSender.live()
        this.now = deps.now ?? Date.now
        this.sleep =
            deps.sleep ?? ((ms) => Effect.sleep(Duration.millis(ms)))
        this.tickMs = deps.tickMs ?? DEFAULT_TICK_MS
        this.cacheTtlMs = deps.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
        this.maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
        this.backoffBaseMs = deps.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS
        this.backoffMaxMs = deps.backoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS
        this.ticks =
            deps.ticks ??
            Stream.fromSchedule(Schedule.spaced(Duration.millis(this.tickMs)))
        this.runTick = deps.runTick ?? true
        this.warn =
            deps.warn ??
            ((message) => {
                this.logger.warn(message)
            })
    }

    /**
     * One fiber owns the cadence. `Stream.runForEach` waits for a flush before pulling the
     * next tick, so a slow store cannot stack passes; interrupting the fiber stops the
     * schedule and releases it.
     */
    onModuleInit(): void {
        if (!this.runTick) return
        if (this.tickFiber !== null) return
        this.tickFiber = Effect.runFork(
            Stream.runForEach(this.ticks, () =>
                this.flushNow().pipe(Effect.catch(() => Effect.void))
            )
        )
    }

    async onModuleDestroy(): Promise<void> {
        if (!this.runTick) {
            this.stopped = true
            return
        }
        const fiber = this.tickFiber
        this.tickFiber = null
        // Interruption waits for the pass in flight, so the final flush below never races it.
        if (fiber !== null) await Effect.runPromise(Fiber.interrupt(fiber))
        // Flush once before refusing new work; a drain that cannot answer in time is
        // still only a delivery-ledger failure.
        await Effect.runPromise(
            this.flushNow().pipe(Effect.catch(() => Effect.void))
        )
        this.stopped = true
    }

    record(record: LogDrainRecord): void {
        try {
            this.batcher.record(record)
        } catch {
            // The batcher is pure; a throw here would be a programming error, and the
            // deployment write has already succeeded. Never let it escape.
        }
    }

    snapshot(): LogDrainQueueSnapshot {
        return {
            depth: this.batcher.depth(),
            capacity: this.maxQueueSize,
            dropped: this.batcher.dropped(),
        }
    }

    /** Invalidate the enabled-drain cache after a create/update/delete. */
    refresh(): void {
        this.cached = null
        this.loadedAt = 0
    }

    /** Drain the queue now and wait for every scheduled batch. Used by tests and shutdown. */
    flushNow(): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            const active = this.flushing
            if (active !== null) {
                yield* Deferred.await(active)
                return
            }
            const gate = yield* Deferred.make<void>()
            this.flushing = gate
            yield* Effect.gen({ self: this }, function* () {
                yield* this.tick()
                const pending = [...this.inFlight.values()]
                    .map((entry) => entry.fiber)
                    .filter(
                        (fiber): fiber is Fiber.Fiber<void> => fiber !== null
                    )
                yield* Effect.forEach(
                    pending,
                    (fiber) => Fiber.await(fiber),
                    { discard: true }
                )
            }).pipe(
                Effect.ensuring(
                    Effect.suspend(() => {
                        if (this.flushing === gate) this.flushing = null
                        return Deferred.succeed(gate, undefined)
                    }).pipe(Effect.asVoid)
                )
            )
        })
    }

    sendTest(
        drainId: string
    ): ReturnType<LogDrainDispatcherShape['sendTest']> {
        return Effect.gen({ self: this }, function* () {
            const drain = yield* this.store.findById(drainId)
            if (drain === null)
                return yield* Effect.fail(new LogDrainNotFoundError(drainId))
            const record = syntheticLogDrainRecord(new Date(this.now()))
            const result = yield* this.attempt({
                destination: drain,
                records: [record],
            })
            const at = new Date(this.now())
            yield* this.store
                .insertDelivery({
                    drainId,
                    status: result.delivered ? 'delivered' : 'failed',
                    batchSize: 1,
                    attempts: 1,
                    statusCode: result.statusCode,
                    error: result.error,
                    firstAttemptAt: at,
                    lastAttemptAt: at,
                    deliveredAt: result.delivered ? at : null,
                })
                .pipe(
                    Effect.catch((error) => {
                        this.warn(
                            `Log drain test for ${drainId} could not record its delivery: ${bounded(
                                messageOf(error)
                            )}`
                        )
                        return Effect.void
                    })
                )
            return {
                delivered: result.delivered,
                statusCode: result.statusCode,
                error: result.error,
                at: at.toISOString(),
            }
        })
    }

    private tick(): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            if (this.stopped) return
            // No queued or buffered line: there is nothing to flush and no reason to poll
            // the drain table on an idle tick.
            if (this.batcher.depth() === 0) return
            const destinations = yield* this.currentDestinations()
            if (!this.destinationsAvailable) return
            const batches = this.batcher.takeDue(destinations, this.now())
            for (const batch of batches) this.schedule(batch)
        })
    }

    private schedule(batch: LogDrainBatch): void {
        const id = batch.destination.id
        const previous = this.inFlight.get(id)?.fiber ?? null
        const entry: InFlightDelivery = { fiber: null }
        const delivery =
            previous === null
                ? this.deliver(batch)
                : Effect.flatMap(Fiber.await(previous), () =>
                      this.deliver(batch)
                  )
        const effect = delivery.pipe(
            Effect.ensuring(
                Effect.sync(() => {
                    if (this.inFlight.get(id) === entry)
                        this.inFlight.delete(id)
                })
            )
        )
        this.inFlight.set(id, entry)
        entry.fiber = Effect.runFork(effect)
    }

    private deliver(batch: LogDrainBatch): Effect.Effect<void> {
        return Effect.gen({ self: this }, function* () {
            const startedAt = new Date(this.now())
            const deliveryId = yield* this.store
                .insertDelivery({
                    drainId: batch.destination.id,
                    status: 'retrying',
                    batchSize: batch.records.length,
                    attempts: 0,
                    statusCode: null,
                    error: null,
                    firstAttemptAt: startedAt,
                    lastAttemptAt: startedAt,
                    deliveredAt: null,
                })
                .pipe(
                    Effect.map((row) => row.id),
                    Effect.catch((error) => {
                        this.warn(
                            `Log drain batch for '${batch.destination.id}' could not open a delivery row: ${bounded(
                                messageOf(error)
                            )}`
                        )
                        return Effect.succeed(null)
                    })
                )
            if (deliveryId === null) return

            for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
                const result = yield* this.attempt(batch)
                const finalFailure =
                    !result.delivered && attempt >= this.maxAttempts
                const status = result.delivered
                    ? 'delivered'
                    : finalFailure
                      ? 'dead-letter'
                      : 'retrying'
                const at = new Date(this.now())
                yield* this.store
                    .updateDelivery(deliveryId, {
                        status,
                        attempts: attempt,
                        statusCode: result.statusCode,
                        error: result.error,
                        lastAttemptAt: at,
                        deliveredAt: result.delivered ? at : null,
                    })
                    .pipe(
                        Effect.catch((error) => {
                            this.warn(
                                `Log drain delivery '${deliveryId}' could not be updated: ${bounded(
                                    messageOf(error)
                                )}`
                            )
                            return Effect.void
                        })
                    )

                if (result.delivered) return
                if (finalFailure) {
                    this.warn(
                        `Log drain '${batch.destination.name}' dead-lettered ${String(
                            batch.records.length
                        )} line(s) after ${String(attempt)} attempt(s)`
                    )
                    return
                }
                yield* this.sleep(this.backoff(attempt))
            }
        })
    }

    private attempt(batch: LogDrainBatch): Effect.Effect<LogDrainSenderResult> {
        return Effect.tryPromise({
            try: () => this.sender.send(batch.destination, batch.records),
            catch: (error) => error,
        }).pipe(
            Effect.catch(() =>
                Effect.succeed({
                    delivered: false,
                    statusCode: null,
                    error: 'request failed',
                })
            )
        )
    }

    private backoff(attempt: number): number {
        return Math.min(
            this.backoffBaseMs * 2 ** Math.max(0, attempt - 1),
            this.backoffMaxMs
        )
    }

    private currentDestinations(): Effect.Effect<LogDrainDestination[]> {
        return Effect.gen({ self: this }, function* () {
            const now = this.now()
            if (this.cached !== null && now - this.loadedAt < this.cacheTtlMs)
                return this.cached
            const listed = yield* this.store.list().pipe(
                Effect.catch((error) => {
                    this.destinationsAvailable = this.cached !== null
                    this.warn(
                        `Log drain destinations could not be read: ${bounded(
                            messageOf(error)
                        )}`
                    )
                    return Effect.succeed(null)
                })
            )
            if (listed !== null) {
                this.cached = listed
                this.destinationsAvailable = true
            }
            this.loadedAt = now
            return this.cached ?? []
        })
    }
}

const messageOf = (error: unknown): string =>
    error instanceof Error ? error.message : String(error)

const bounded = (value: string): string =>
    redactLogLine(value.length <= 300 ? value : `${value.slice(0, 300)}…`)
