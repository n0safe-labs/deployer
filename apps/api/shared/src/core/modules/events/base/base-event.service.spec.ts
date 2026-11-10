import { Effect, Fiber, Stream } from 'effect'
import { describe, it, expect, afterEach, vi } from 'vitest'
import * as z from 'zod/v4'

import {
    contractBuilder,
    EventLogUnavailable,
    type EventLogStoreShape,
    type PersistedEventLog,
} from '@deployer/events'

import { BaseEventService } from './base-event.service'

const testContracts = {
    progress: contractBuilder()
        .input(z.object({ taskId: z.string() }))
        .output(z.object({ step: z.string(), seq: z.number() }))
        .build(),
}

// Subclass with a tiny flush batch so a single emit triggers a flush attempt
// on the NEXT emit crossing the threshold — we want to drive `flush` via emit.
class TinyBatchTestService extends BaseEventService<
    typeof testContracts,
    'test'
> {
    constructor() {
        super('test', testContracts)
    }
}

function setTinyBatch(svc: TinyBatchTestService): void {
    ;(
        svc as unknown as { pendingFlushBatchSize: number }
    ).pendingFlushBatchSize = 2
}

const emptyFind = () => Promise.resolve([])

/** A Promise-shaped log, as an Effect store whose rejections are `EventLogUnavailable`. */
type EventLogPersistenceAdapter = {
    insertMany(logs: PersistedEventLog[]): Promise<void>
    findRecentByEventKey: () => Promise<PersistedEventLog[]>
    findRecentByEventName: () => Promise<PersistedEventLog[]>
}

const asStore = (adapter: EventLogPersistenceAdapter): EventLogStoreShape => {
    const lift = <A>(run: () => Promise<A>) =>
        Effect.tryPromise({
            try: run,
            catch: (cause) =>
                new EventLogUnavailable({
                    reason:
                        cause instanceof Error ? cause.message : String(cause),
                    cause,
                }),
        })
    return {
        insertMany: (logs) => lift(() => adapter.insertMany([...logs])),
        findRecentByEventKey: () => lift(() => adapter.findRecentByEventKey()),
        findRecentByEventName: () =>
            lift(() => adapter.findRecentByEventName()),
    }
}

afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    BaseEventService.clearRegistryForTests()
})

describe('BaseEventService persistence retry', () => {
    it('does NOT drop a pending batch when insertMany fails; retries and drains on success', async () => {
        vi.useFakeTimers()

        const inserted: unknown[] = []
        let callCount = 0
        const adapter: EventLogPersistenceAdapter = {
            insertMany: vi.fn(async (logs) => {
                callCount += 1
                if (callCount === 1) {
                    throw new Error('relation "core_event_logs" does not exist')
                }
                inserted.push(...logs)
            }),
            findRecentByEventKey: emptyFind,
            findRecentByEventName: emptyFind,
        }
        BaseEventService.configureEventLogStore(asStore(adapter))

        const svc = new TinyBatchTestService()
        setTinyBatch(svc)

        // Emit twice to cross the batch threshold (size 2) → triggers a flush that FAILS.
        svc.emit('progress', { taskId: 'a' }, { step: 'x', seq: 1 })
        svc.emit('progress', { taskId: 'a' }, { step: 'y', seq: 2 })

        // First attempt fails (retry scheduled). Advance the unref'd retry timer.
        await vi.advanceTimersByTimeAsync(2_000)

        // The retry must have succeeded and drained the batch; the batch was NOT dropped.
        expect(inserted.length).toBe(2)
        expect(adapter.insertMany).toHaveBeenCalledTimes(2)

        svc.dispose()
        vi.useRealTimers()
    })

    it('keeps emitting-subscribers working even when persistence is down (audit is best-effort)', async () => {
        const adapter: EventLogPersistenceAdapter = {
            insertMany: vi.fn().mockRejectedValue(new Error('db down')),
            findRecentByEventKey: emptyFind,
            findRecentByEventName: emptyFind,
        }
        BaseEventService.configureEventLogStore(asStore(adapter))

        const svc = new TinyBatchTestService()
        const received: string[] = []

        // The stream is a `Stream` now, so it is consumed on a fiber with a collector — the same
        // shape an application uses, instead of the RxJS `.subscribe()` the API no longer returns.
        const fiber = Effect.runFork(
            svc
                .subscribe$('progress', { taskId: 'live' })
                .pipe(
                    Stream.take(2),
                    Stream.runForEach((e) =>
                        Effect.sync(() => {
                            received.push(e.step)
                        })
                    )
                )
        )

        svc.emit('progress', { taskId: 'live' }, { step: 'a', seq: 1 })
        svc.emit('progress', { taskId: 'live' }, { step: 'b', seq: 2 })

        await Effect.runPromise(Fiber.join(fiber))
        expect(received).toEqual(['a', 'b'])
        svc.dispose()
    })
})
