import { Logger } from '@nestjs/common'
import { Duration, Effect, Fiber, Schedule, Stream } from 'effect'

import type {
    LogDrainFlushResult,
    LogDrainTestResult,
} from '@deployer/runtime-contracts'

import { LogDrainBatcher } from './log-drain.batcher'
import { syntheticLogDrainRecord } from './log-drain.payloads'
import {
    LogDrainNotFoundError,
    redactAndBoundLogDrainError,
    redactLogLine,
} from './log-drain.rules'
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
    readonly flushNow: () => Promise<LogDrainFlushResult>
    readonly sendTest: (drainId: string) => Promise<LogDrainTestResult>
    readonly enabledDestinationCount?: () => Promise<number>
}

export type LogDrainDispatcherDeps = {
    readonly sender?: LogDrainSenderShape
    readonly now?: () => number
    readonly sleep?: (ms: number) => Promise<void>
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
}

const DEFAULT_TICK_MS = 500
const DEFAULT_CACHE_TTL_MS = 5_000
const DEFAULT_MAX_QUEUE = 5_000
const DEFAULT_MAX_ATTEMPTS = 4
const DEFAULT_BACKOFF_BASE_MS = 500
const DEFAULT_BACKOFF_MAX_MS = 30_000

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
    private readonly sleep: (ms: number) => Promise<void>
    private readonly tickMs: number
    private readonly cacheTtlMs: number
    private readonly maxAttempts: number
    private readonly backoffBaseMs: number
    private readonly backoffMaxMs: number
    private readonly warn: (message: string) => void
    private readonly ticks: Stream.Stream<unknown>
    private readonly logger = new Logger('LogDrainDispatcher')
    private readonly inFlight = new Map<string, Promise<void>>()
    private readonly maxQueueSize: number
    private tickFiber: Fiber.Fiber<void> | null = null
    private cached: LogDrainDestination[] | null = null
    private loadedAt = 0
    private destinationsAvailable = true
    private flushing: Promise<number> | null = null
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
            deps.sleep ??
            ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
        this.tickMs = deps.tickMs ?? DEFAULT_TICK_MS
        this.cacheTtlMs = deps.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS
        this.maxAttempts = deps.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
        this.backoffBaseMs = deps.backoffBaseMs ?? DEFAULT_BACKOFF_BASE_MS
        this.backoffMaxMs = deps.backoffMaxMs ?? DEFAULT_BACKOFF_MAX_MS
        this.ticks =
            deps.ticks ??
            Stream.fromSchedule(Schedule.spaced(Duration.millis(this.tickMs)))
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
        if (this.tickFiber !== null) return
        this.tickFiber = Effect.runFork(
            Stream.runForEach(this.ticks, () =>
                Effect.promise(() => this.flushDue().catch(() => undefined))
            )
        )
    }

    async onModuleDestroy(): Promise<void> {
        const fiber = this.tickFiber
        this.tickFiber = null
        // Interruption waits for the pass in flight, so the final flush below never races it.
        if (fiber !== null) await Effect.runPromise(Fiber.interrupt(fiber))
        // Flush once before refusing new work; a drain that cannot answer in time is
        // still only a delivery-ledger failure.
        await this.flushNow().catch(() => undefined)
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

    /**
     * Fresh count of enabled destinations. Used by the app-log emit drain worker
     * to return an honest zero (no outbound) when no drain is configured and to
     * distinguish that from a missing/unavailable dispatcher.
     */
    async enabledDestinationCount(): Promise<number> {
        const destinations = await this.store.list()
        return destinations.filter((destination) => destination.enabled).length
    }

    /** Invalidate the enabled-drain cache after a create/update/delete. */
    refresh(): void {
        this.cached = null
        this.loadedAt = 0
    }

    /**
     * Manual flush: schedule every pending line now (regardless of the saved flush
     * interval), wait for the scheduled batches to settle, and return an honest
     * summary. Receiver outcomes are recorded in the delivery ledger; this result
     * never claims a batch was delivered.
     */
    async flushNow(): Promise<LogDrainFlushResult> {
        while (this.flushing !== null) {
            await this.flushing.catch(() => 0)
        }
        const run = this.flushWith(true)
        this.flushing = run
        try {
            const batches = await run
            return {
                batches,
                queue: this.snapshot(),
                at: new Date(this.now()).toISOString(),
            }
        } finally {
            if (this.flushing === run) this.flushing = null
        }
    }

    /** Scheduled cadence pass: only due batches, never a forced partial. */
    private async flushDue(): Promise<void> {
        if (this.flushing !== null) {
            await this.flushing.catch(() => 0)
            return
        }
        const run = this.flushWith(false)
        this.flushing = run
        try {
            await run
        } finally {
            if (this.flushing === run) this.flushing = null
        }
    }

    private async flushWith(force: boolean): Promise<number> {
        const batches = await this.tick(force)
        await Promise.allSettled([...this.inFlight.values()])
        return batches
    }

    async sendTest(drainId: string): Promise<LogDrainTestResult> {
        const drain = await this.store.findById(drainId)
        if (drain === null) throw new LogDrainNotFoundError(drainId)
        const record = syntheticLogDrainRecord(new Date(this.now()))
        let result: LogDrainSenderResult
        try {
            result = this.redactResult(
                drain,
                await this.sender.send(drain, [record])
            )
        } catch {
            result = {
                delivered: false,
                statusCode: null,
                error: 'request failed',
            }
        }
        const at = new Date(this.now())
        try {
            await this.store.insertDelivery({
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
        } catch (error) {
            this.warn(
                `Log drain test for ${drainId} could not record its delivery: ${bounded(
                    error instanceof Error ? error.message : String(error)
                )}`
            )
        }
        return {
            delivered: result.delivered,
            statusCode: result.statusCode,
            error: result.error,
            at: at.toISOString(),
        }
    }

    private async tick(force: boolean): Promise<number> {
        if (this.stopped) return 0
        // No queued or buffered line: there is nothing to flush and no reason to poll
        // the drain table on an idle tick.
        if (this.batcher.depth() === 0) return 0
        const destinations = await this.currentDestinations()
        if (!this.destinationsAvailable) return 0
        const batches = this.batcher.takeDue(destinations, this.now(), force)
        for (const batch of batches) this.schedule(batch)
        return batches.length
    }

    private schedule(batch: LogDrainBatch): void {
        const id = batch.destination.id
        const previous = this.inFlight.get(id) ?? Promise.resolve()
        const run = previous.then(
            () => this.deliver(batch),
            () => this.deliver(batch)
        )
        this.inFlight.set(id, run)
        void run
            .finally(() => {
                if (this.inFlight.get(id) === run) this.inFlight.delete(id)
            })
            .catch(() => undefined)
    }

    private async deliver(batch: LogDrainBatch): Promise<void> {
        const startedAt = new Date(this.now())
        let deliveryId: string
        try {
            const row = await this.store.insertDelivery({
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
            deliveryId = row.id
        } catch (error) {
            this.warn(
                `Log drain batch for '${batch.destination.id}' could not open a delivery row: ${bounded(
                    error instanceof Error ? error.message : String(error)
                )}`
            )
            return
        }

        for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
            const result = this.redactResult(
                batch.destination,
                await this.attempt(batch)
            )
            const finalFailure =
                !result.delivered && attempt >= this.maxAttempts
            const status = result.delivered
                ? 'delivered'
                : finalFailure
                  ? 'dead-letter'
                  : 'retrying'
            const at = new Date(this.now())
            try {
                await this.store.updateDelivery(deliveryId, {
                    status,
                    attempts: attempt,
                    statusCode: result.statusCode,
                    error: result.error,
                    lastAttemptAt: at,
                    deliveredAt: result.delivered ? at : null,
                })
            } catch (error) {
                this.warn(
                    `Log drain delivery '${deliveryId}' could not be updated: ${bounded(
                        error instanceof Error ? error.message : String(error)
                    )}`
                )
            }

            if (result.delivered) return
            if (finalFailure) {
                this.warn(
                    `Log drain '${batch.destination.name}' dead-lettered ${String(
                        batch.records.length
                    )} line(s) after ${String(attempt)} attempt(s)`
                )
                return
            }
            await this.sleep(this.backoff(attempt))
        }
    }

    private async attempt(batch: LogDrainBatch): Promise<LogDrainSenderResult> {
        try {
            return await this.sender.send(batch.destination, batch.records)
        } catch {
            return {
                delivered: false,
                statusCode: null,
                error: 'request failed',
            }
        }
    }

    /**
     * Defense in depth at the persistence boundary: even a sender that returned
     * an unredacted error cannot store the target URL/host/query, token or a
     * configured header value in the delivery ledger.
     */
    private redactResult(
        drain: LogDrainDestination,
        result: LogDrainSenderResult
    ): LogDrainSenderResult {
        return {
            delivered: result.delivered,
            statusCode: result.statusCode,
            error:
                result.error === null
                    ? null
                    : redactAndBoundLogDrainError(result.error, drain),
        }
    }

    private backoff(attempt: number): number {
        return Math.min(
            this.backoffBaseMs * 2 ** Math.max(0, attempt - 1),
            this.backoffMaxMs
        )
    }

    private async currentDestinations(): Promise<LogDrainDestination[]> {
        const now = this.now()
        if (this.cached !== null && now - this.loadedAt < this.cacheTtlMs)
            return this.cached
        try {
            this.cached = await this.store.list()
            this.destinationsAvailable = true
        } catch (error) {
            this.destinationsAvailable = this.cached !== null
            this.warn(
                `Log drain destinations could not be read: ${bounded(
                    error instanceof Error ? error.message : String(error)
                )}`
            )
        }
        this.loadedAt = now
        return this.cached ?? []
    }
}

const bounded = (value: string): string =>
    redactLogLine(value.length <= 300 ? value : `${value.slice(0, 300)}…`)
