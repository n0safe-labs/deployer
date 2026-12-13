import { Deferred, Effect, Fiber } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    AppLifecyclePhase,
    type AppLifecycleShape,
} from '@n0safe-labs/lifecycle'

import { StorageFailure } from '../../database/storage'

import {
    EventConsumerFailed,
    EventConsumerRegistry,
} from '../consumers/event-consumer-registry'

import {
    jitteredPollDelayMs,
    LocalEventOutboxDispatcherService,
} from './local-event-outbox-dispatcher.service'

import type { LocalEventOutboxRepositoryShape } from './local-event-outbox.repository'

function createLifecycleMock(
    phase: AppLifecyclePhase = AppLifecyclePhase.READY
) {
    return { stateNow: () => ({ phase }) } as unknown as AppLifecycleShape
}

type OutboxRow = {
    id: string
    state: 'pending' | 'dispatching' | 'sent' | 'dead_letter'
    retryCount: number
    payload: Record<string, unknown>
    createdAt: Date
}

/**
 * A repository mock that models the CLAIM, not a plain read.
 *
 * The previous mock returned `findDue()` rows on every call, which made a
 * concurrency test impossible to write: nothing represented "this row is now owned
 * by someone else". `claimDue` pops the rows it hands out, exactly like the real
 * UPDATE ... SKIP LOCKED does, so two dispatchers sharing this mock cannot both
 * receive the same row.
 */
function createOutboxRepositoryMock() {
    const rows: OutboxRow[] = []
    const updates: (Record<string, unknown> & { id: string })[] = []
    const dispatched: string[] = []

    const repository = {
        claimDue: vi.fn((limit: number) => {
            // Claimable = still pending. Claiming REMOVES it, as the real claim does, and — like the real
            // SQL — counts the attempt.
            const claimed = rows
                .filter((r) => r.state === 'pending')
                .slice(0, limit)
            for (const row of claimed) {
                row.state = 'dispatching'
                row.retryCount += 1
            }
            return Effect.succeed(claimed)
        }),
        findById: vi.fn((id: string) =>
            Effect.succeed(rows.find((row) => row.id === id) ?? null)
        ),
        hasSentDuplicateEventId: vi.fn(() => Effect.succeed(false)),
        findByEventId: vi.fn(() => Effect.succeed(null)),
        deliveredConsumers: vi.fn((_id: string) =>
            Effect.succeed([] as string[])
        ),
        markConsumerDelivered: vi.fn(
            (_id: string, _consumer: string) => Effect.void
        ),
        markSent: vi.fn((id: string) =>
            // Lazy, like the real repository: the effect must not write until it RUNS.
            Effect.suspend(() => {
                updates.push({ id, state: 'sent' })
                dispatched.push(id)
                const row = rows.find((r) => r.id === id)
                if (row) row.state = 'sent'
                return Effect.succeed(true)
            })
        ),
        scheduleRetry: vi.fn(
            (id: string, attempt: number, maxRetries: number) => {
                if (attempt >= maxRetries) {
                    updates.push({
                        id,
                        state: 'dead_letter',
                        retryCount: attempt,
                    })
                    return Effect.succeed('dead_letter' as const)
                }
                updates.push({
                    id,
                    state: 'pending',
                    retryCount: attempt,
                })
                const row = rows.find((r) => r.id === id)
                if (row) row.state = 'pending'
                return Effect.succeed('retry' as const)
            }
        ),
        markDeadLetter: vi.fn((id: string, attempt: number) => {
            updates.push({ id, state: 'dead_letter', retryCount: attempt })
            const row = rows.find((r) => r.id === id)
            if (row) row.state = 'dead_letter'
            return Effect.succeed(true)
        }),
        enqueue: vi.fn(() => Effect.void),
        findByTopic: vi.fn(() => Effect.succeed([])),
    }

    return {
        repository: repository as unknown as LocalEventOutboxRepositoryShape,
        repositoryMock: repository,
        rows,
        updates,
        dispatched,
    }
}

describe('LocalEventOutboxDispatcherService', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('marks invalid envelopes as dead-letter', async () => {
        const mock = createOutboxRepositoryMock()
        const service = new LocalEventOutboxDispatcherService.live(
            mock.repository,
            createLifecycleMock()
        )

        mock.rows.push({
            id: 'outbox-1',
            state: 'pending',
            retryCount: 0,
            payload: { invalid: true },
            createdAt: new Date(),
        })

        await Effect.runPromise(service.dispatchPending(10))

        expect(mock.updates.some((set) => set.state === 'dead_letter')).toBe(
            true
        )
    })

    it('marks duplicate sent event envelopes as sent without re-dispatch', async () => {
        const mock = createOutboxRepositoryMock()
        const service = new LocalEventOutboxDispatcherService.live(
            mock.repository,
            createLifecycleMock()
        )

        const payload = {
            eventId: '11111111-1111-4111-8111-111111111111',
            aggregateType: 'service',
            aggregateId: 'svc-1',
            eventType: 'service.updated',
            version: '1',
            occurredAt: new Date().toISOString(),
            payload: { serviceId: 'svc-1' },
            metadata: { source: 'test' },
        }

        mock.rows.push({
            id: 'outbox-2',
            state: 'pending',
            retryCount: 0,
            payload,
            createdAt: new Date(),
        })
        ;(
            mock.repositoryMock.hasSentDuplicateEventId as ReturnType<
                typeof vi.fn
            >
        ).mockReturnValueOnce(Effect.succeed(true))

        await Effect.runPromise(service.dispatchPending(10))

        expect(mock.updates.some((set) => set.state === 'sent')).toBe(true)
    })

    it('schedules retry when dispatch update fails', async () => {
        const mock = createOutboxRepositoryMock()
        const service = new LocalEventOutboxDispatcherService.live(
            mock.repository,
            createLifecycleMock()
        )

        const payload = {
            eventId: '22222222-2222-4222-8222-222222222222',
            aggregateType: 'deployment',
            aggregateId: 'dep-1',
            eventType: 'deployment.updated',
            version: '1',
            occurredAt: new Date().toISOString(),
            payload: { deploymentId: 'dep-1' },
            metadata: { source: 'test' },
        }

        mock.rows.push({
            id: 'outbox-3',
            state: 'pending',
            retryCount: 0,
            payload,
            createdAt: new Date(),
        })
        // First markSent throws → retry scheduled.
        let markSentCalls = 0
        vi.mocked(mock.repositoryMock.markSent).mockImplementation(() => {
            markSentCalls += 1
            return markSentCalls === 1
                ? Effect.fail(new Error('forced-update-failure'))
                : Effect.void
        })

        await Effect.runPromise(service.dispatchPending(10))

        const retryUpdate = mock.updates.find(
            (set) => set.state === 'pending' && set.retryCount === 1
        )
        expect(retryUpdate).toBeDefined()
    })

    /**
     * The bug this phase exists to fix.
     *
     * Four services (project, runtime, fleet) plus the monolith all run this
     * dispatcher against ONE table. With `findDue` the read was not a claim, so two
     * dispatchers could read the same pending row and both deliver it — the row was
     * only marked `sent` after the fact, which is too late to prevent the second
     * delivery.
     *
     * The claim makes ownership a precondition of reading: `claimDue` removes the
     * row from the claimable set before returning it, so a concurrent dispatcher
     * cannot see it. This test runs two dispatchers over one shared repository and
     * asserts each event is dispatched exactly once.
     */
    it('dispatches each event exactly once when two dispatchers run concurrently', async () => {
        const mock = createOutboxRepositoryMock()
        const first = new LocalEventOutboxDispatcherService.live(
            mock.repository,
            createLifecycleMock()
        )
        const second = new LocalEventOutboxDispatcherService.live(
            mock.repository,
            createLifecycleMock()
        )

        const EVENTS = 20
        for (let i = 0; i < EVENTS; i += 1) {
            mock.rows.push({
                id: `outbox-${String(i)}`,
                state: 'pending',
                retryCount: 0,
                payload: {
                    eventId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
                    aggregateType: 'service',
                    aggregateId: `svc-${String(i)}`,
                    eventType: 'service.updated',
                    version: '1',
                    occurredAt: new Date().toISOString(),
                    payload: { serviceId: `svc-${String(i)}` },
                    metadata: { source: 'test' },
                },
                createdAt: new Date(),
            })
        }

        // Both claim the whole backlog at once, so without a claim they would each
        // see all 20 and deliver 40.
        await Promise.all([
            Effect.runPromise(first.dispatchPending(EVENTS)),
            Effect.runPromise(second.dispatchPending(EVENTS)),
        ])

        const distinct = new Set(mock.dispatched)
        expect(mock.dispatched).toHaveLength(EVENTS)
        expect(distinct.size).toBe(EVENTS)
    })

    it('publishes a claimed event to the named consumers before closing the row', async () => {
        const mock = createOutboxRepositoryMock()
        const delivered: string[] = []
        const service = new LocalEventOutboxDispatcherService.live(
            mock.repository,
            createLifecycleMock(),
            undefined,
            {
                register: () => Effect.void,
                names: ['audit'],
                has: () => false,
                handleOne: () => Effect.void,
                publish: (event) =>
                    Effect.sync(() => delivered.push(event.eventType)),
            }
        )

        mock.rows.push({
            id: 'outbox-consumer',
            state: 'pending',
            retryCount: 0,
            payload: {
                eventId: '44444444-4444-4444-8444-444444444444',
                aggregateType: 'deployment',
                aggregateId: 'dep-1',
                eventType: 'deployment.failed',
                version: '1',
                occurredAt: new Date().toISOString(),
                payload: {},
                metadata: { source: 'test' },
            },
            createdAt: new Date(),
        })

        await Effect.runPromise(service.dispatchPending(10))

        expect(delivered).toEqual(['deployment.failed'])
        expect(mock.updates.some((set) => set.state === 'sent')).toBe(true)
    })

    it('records a durable cursor per consumer, and skips a consumer that already handled the row', async () => {
        const mock = createOutboxRepositoryMock()
        const delivered: string[] = []
        const marks: string[] = []
        // The real registry, so the skip and the cursor callback are exercised as wired.
        const consumers = new EventConsumerRegistry.live()
        await Effect.runPromise(
            consumers.register({
                name: 'audit',
                handle: () => Effect.sync(() => delivered.push('audit')),
            })
        )
        await Effect.runPromise(
            consumers.register({
                name: 'notify',
                handle: () => Effect.sync(() => delivered.push('notify')),
            })
        )
        mock.repositoryMock.deliveredConsumers = vi.fn((_id: string) =>
            Effect.succeed(['audit'])
        )
        mock.repositoryMock.markConsumerDelivered = vi.fn(
            (_id: string, consumer: string) =>
                Effect.sync(() => {
                    marks.push(consumer)
                })
        )

        const service = new LocalEventOutboxDispatcherService.live(
            mock.repository,
            createLifecycleMock(),
            undefined,
            consumers
        )

        mock.rows.push({
            id: 'outbox-cursor',
            state: 'pending',
            retryCount: 0,
            payload: {
                eventId: '66666666-6666-4666-8666-666666666666',
                aggregateType: 'deployment',
                aggregateId: 'dep-3',
                eventType: 'deployment.failed',
                version: '1',
                occurredAt: new Date().toISOString(),
                payload: {},
            },
            createdAt: new Date(),
        })

        await Effect.runPromise(service.dispatchPending(10))

        expect(delivered).toEqual(['notify'])
        expect(marks).toEqual(['notify'])
    })

    it('keeps the row for a retry when a consumer fails', async () => {
        const mock = createOutboxRepositoryMock()
        const service = new LocalEventOutboxDispatcherService.live(
            mock.repository,
            createLifecycleMock(),
            undefined,
            {
                register: () => Effect.void,
                names: ['notify'],
                has: () => false,
                handleOne: () => Effect.void,
                publish: () =>
                    Effect.fail(
                        new EventConsumerFailed({
                            consumer: 'notify',
                            eventId: '55555555-5555-4555-8555-555555555555',
                        })
                    ),
            }
        )

        mock.rows.push({
            id: 'outbox-consumer-failure',
            state: 'pending',
            retryCount: 0,
            payload: {
                eventId: '55555555-5555-4555-8555-555555555555',
                aggregateType: 'deployment',
                aggregateId: 'dep-2',
                eventType: 'deployment.failed',
                version: '1',
                occurredAt: new Date().toISOString(),
                payload: {},
                metadata: { source: 'test' },
            },
            createdAt: new Date(),
        })

        await Effect.runPromise(service.dispatchPending(10))

        expect(mock.updates.some((set) => set.state === 'sent')).toBe(false)
        expect(
            mock.updates.some(
                (set) => set.state === 'pending' && set.retryCount === 1
            )
        ).toBe(true)
    })

    it('keeps dispatching the rest of the batch when one consumer throws', async () => {
        const mock = createOutboxRepositoryMock()
        let calls = 0
        const service = new LocalEventOutboxDispatcherService.live(
            mock.repository,
            createLifecycleMock(),
            undefined,
            {
                register: () => Effect.void,
                names: ['notify'],
                has: () => false,
                handleOne: () => Effect.void,
                // The FIRST delivery dies (a throw, not a typed failure); the second succeeds. A throw must
                // spend an attempt on its own row and leave the rest of the claimed batch alone.
                publish: () => {
                    calls += 1
                    return calls === 1
                        ? Effect.die(new Error('consumer crashed'))
                        : Effect.void
                },
            }
        )

        for (const [id, eventId] of [
            ['outbox-first', '88888888-8888-4888-8888-888888888888'],
            ['outbox-second', '99999999-9999-4999-8999-999999999999'],
        ] as const) {
            mock.rows.push({
                id,
                state: 'pending',
                retryCount: 0,
                payload: {
                    eventId,
                    aggregateType: 'deployment',
                    aggregateId: 'dep-1',
                    eventType: 'deployment.failed',
                    version: '1',
                    occurredAt: new Date().toISOString(),
                    payload: {},
                },
                createdAt: new Date(),
            })
        }

        await Effect.runPromise(service.dispatchPending(10))

        expect(
            mock.updates.some(
                (set) =>
                    set.id === 'outbox-first' &&
                    set.state === 'pending' &&
                    set.retryCount === 1
            )
        ).toBe(true)
        expect(mock.dispatched).toEqual(['outbox-second'])
    })

    it('spreads the poll interval by 0–1000 ms', () => {
        expect(jitteredPollDelayMs(3_000, () => 0)).toBe(3_000)
        expect(jitteredPollDelayMs(3_000, () => 0.5)).toBe(3_500)
        expect(jitteredPollDelayMs(3_000, () => 1)).toBe(4_000)
    })

    it('runs the durable consumer catch-up at the end of every dispatcher tick', async () => {
        const mock = createOutboxRepositoryMock()
        const ticked = Effect.runSync(Deferred.make<undefined>())
        const catchUp = {
            catchUpAll: vi.fn(() =>
                Effect.sync(() => {
                    Effect.runSync(Deferred.succeed(ticked, undefined))
                    return {
                        delivered: 0,
                        failed: 0,
                        deadLettered: 0,
                        lag: 0,
                    }
                })
            ),
        }
        const service = new LocalEventOutboxDispatcherService.live(
            mock.repository,
            createLifecycleMock(),
            1,
            undefined,
            undefined,
            catchUp,
            () => 0
        )

        // `run` is the one lifecycle tick; there is no second timer to observe.
        const fiber = Effect.runFork(service.run())
        await Effect.runPromise(Deferred.await(ticked))
        await Effect.runPromise(Fiber.interrupt(fiber))

        expect(catchUp.catchUpAll).toHaveBeenCalled()
    })

    it('keeps the dispatched batch when the consumer catch-up fails', async () => {
        const mock = createOutboxRepositoryMock()
        const failed = Effect.runSync(Deferred.make<undefined>())
        const catchUp = {
            catchUpAll: () =>
                Effect.suspend(() => {
                    Effect.runSync(Deferred.succeed(failed, undefined))
                    return Effect.fail(
                        new StorageFailure({
                            cause: new Error('cursor store down'),
                        })
                    )
                }),
        }
        mock.rows.push({
            id: 'outbox-tick-catch-up',
            state: 'pending',
            retryCount: 0,
            payload: {
                eventId: '12121212-1212-4212-8212-121212121212',
                aggregateType: 'deployment',
                aggregateId: 'dep-4',
                eventType: 'deployment.failed',
                version: '1',
                occurredAt: new Date().toISOString(),
                payload: {},
            },
            createdAt: new Date(),
        })
        const service = new LocalEventOutboxDispatcherService.live(
            mock.repository,
            createLifecycleMock(),
            1,
            undefined,
            undefined,
            catchUp,
            () => 0
        )

        const fiber = Effect.runFork(service.run())
        await Effect.runPromise(Deferred.await(failed))
        await Effect.runPromise(Fiber.interrupt(fiber))

        // The claim and its commit ran BEFORE the catch-up; a catch-up failure must not undo them,
        // and the loop (interrupted by the test, not by the failure) would have retried next tick.
        expect(mock.dispatched).toEqual(['outbox-tick-catch-up'])
    })

    it('does not re-dispatch a row that is already claimed by another dispatcher', async () => {
        const mock = createOutboxRepositoryMock()
        const service = new LocalEventOutboxDispatcherService.live(
            mock.repository,
            createLifecycleMock()
        )

        mock.rows.push({
            id: 'outbox-taken',
            state: 'dispatching',
            retryCount: 0,
            payload: {
                eventId: '33333333-3333-4333-8333-333333333333',
                aggregateType: 'service',
                aggregateId: 'svc-taken',
                eventType: 'service.updated',
                version: '1',
                occurredAt: new Date().toISOString(),
                payload: {},
                metadata: { source: 'test' },
            },
            createdAt: new Date(),
        })

        await Effect.runPromise(service.dispatchPending(10))

        // A row mid-dispatch belongs to someone else: it must not be claimed.
        expect(mock.dispatched).toHaveLength(0)
    })
})
