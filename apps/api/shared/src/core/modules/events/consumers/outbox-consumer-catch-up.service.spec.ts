import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import { type EventConsumerCursorRepositoryShape } from './event-consumer-cursor.repository'
import { EventConsumerRegistry } from './event-consumer-registry'
import {
    MAX_DELIVERY_ATTEMPTS,
    OutboxConsumerCatchUp,
} from './outbox-consumer-catch-up.service'

import type {
    LocalEventOutboxRepositoryShape,
    OutboxRow,
} from '../outbox/local-event-outbox.repository'

type OutboxState = OutboxRow['state']

const BASE_TIME = Date.parse('2026-12-10T09:00:00.000Z')

const uuid = (suffix: string): string =>
    `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`

function envelope(eventNumber: number): CoreDomainEventEnvelope {
    return {
        eventId: uuid(String(eventNumber)),
        aggregateType: 'deployment',
        aggregateId: `dep-${String(eventNumber)}`,
        eventType: 'deployment.failed',
        version: '1',
        occurredAt: new Date(BASE_TIME + eventNumber).toISOString(),
        payload: { deploymentId: `dep-${String(eventNumber)}` },
    }
}

type FakeRow = {
    readonly id: string
    readonly createdAt: Date
    readonly topic: string
    readonly state: OutboxState
    readonly payload: Record<string, unknown>
}

function row(eventNumber: number, state: OutboxState = 'sent'): FakeRow {
    return {
        id: uuid(String(eventNumber)),
        createdAt: new Date(BASE_TIME + eventNumber),
        topic: 'deployment.events',
        state,
        payload: envelope(eventNumber) as unknown as Record<string, unknown>,
    }
}

const asOutboxRow = (row: FakeRow): OutboxRow =>
    ({
        id: row.id,
        nodeId: 'node-a',
        topic: row.topic,
        payload: row.payload,
        state: row.state,
        retryCount: 0,
        nextRetryAt: null,
        eventId: envelope(Number.parseInt(row.id.slice(-12), 10)).eventId,
        lockedUntil: null,
        createdAt: row.createdAt,
        updatedAt: row.createdAt,
    }) as OutboxRow

/**
 * An in-memory outbox that models the two reads the catch-up relies on: the keyset read after a
 * position (EVERY state, including `sent` rows another process dispatched) and the delivery
 * markers. Everything else is a stub — the catch-up never calls it.
 */
function createOutboxMock(rows: FakeRow[]) {
    const markers = new Map<string, Set<string>>()

    const after = (
        input: Parameters<LocalEventOutboxRepositoryShape['listAfter']>[0],
        candidate: FakeRow
    ): boolean => {
        if (input.afterCreatedAt === null || input.afterId === null) return true
        const time = candidate.createdAt.getTime()
        const afterTime = input.afterCreatedAt.getTime()
        return (
            time > afterTime ||
            (time === afterTime && candidate.id > input.afterId)
        )
    }

    const repository = {
        listAfter: vi.fn(
            (
                input: Parameters<
                    LocalEventOutboxRepositoryShape['listAfter']
                >[0]
            ) =>
                Effect.succeed(
                    rows
                        .filter(
                            (candidate) =>
                                (input.topic === undefined ||
                                    candidate.topic === input.topic) &&
                                after(input, candidate)
                        )
                        .sort(
                            (left, right) =>
                                left.createdAt.getTime() -
                                    right.createdAt.getTime() ||
                                left.id.localeCompare(right.id)
                        )
                        .slice(0, input.limit)
                        .map(asOutboxRow)
                )
        ),
        deliveredConsumers: vi.fn((outboxId: string) =>
            Effect.succeed([...(markers.get(outboxId) ?? [])])
        ),
        markConsumerDelivered: vi.fn((outboxId: string, consumer: string) =>
            Effect.sync(() => {
                const seen = markers.get(outboxId) ?? new Set<string>()
                seen.add(consumer)
                markers.set(outboxId, seen)
            })
        ),
        enqueue: vi.fn(() => Effect.void),
        findByTopic: vi.fn(() => Effect.succeed([])),
        claimDue: vi.fn(() => Effect.succeed([])),
        reclaimExpired: vi.fn(() => Effect.succeed(0)),
        findById: vi.fn(() => Effect.succeed(null)),
        findByEventId: vi.fn(() => Effect.succeed(null)),
        hasSentDuplicateEventId: vi.fn(() => Effect.succeed(false)),
        markSent: vi.fn(() => Effect.succeed(true)),
        scheduleRetry: vi.fn(() => Effect.succeed('retry' as const)),
        markDeadLetter: vi.fn(() => Effect.succeed(true)),
    }

    return {
        repository: repository as unknown as LocalEventOutboxRepositoryShape,
        repositoryMock: repository,
        markers,
        mark: (outboxId: string, consumer: string) => {
            const seen = markers.get(outboxId) ?? new Set<string>()
            seen.add(consumer)
            markers.set(outboxId, seen)
        },
    }
}

type FakeCursor = {
    consumer: string
    stream: string
    lastOutboxId: string | null
    lastCreatedAt: Date | null
    lastEventId: string | null
    deliveredCount: number
    failureCount: number
    lastError: string | null
    lastFailureAt: Date | null
    deadLetterCount: number
    updatedAt: Date
}

type FakeDeadLetter = {
    readonly consumer: string
    readonly stream: string
    readonly outboxId: string
    readonly eventId: string | null
    readonly topic: string
    readonly error: string
    readonly attempts: number
}

/**
 * The durable half, in memory: the compare-and-set is modelled exactly (a stale previous position
 * is refused) so a spec can assert that a cursor moved only from the value that was read.
 */
function createCursorMock() {
    const cursors = new Map<string, FakeCursor>()
    const deadLetters: FakeDeadLetter[] = []
    const advances: {
        consumer: string
        from: string | null
        to: string
        deadLettered: boolean
    }[] = []
    const failures: { consumer: string; attempts: number }[] = []

    const key = (consumer: string, stream: string) => `${consumer}::${stream}`
    const find = (consumer: string, stream: string) =>
        cursors.get(key(consumer, stream))

    const repository = {
        load: vi.fn((consumer: string, stream: string) =>
            Effect.sync(() => {
                const stored = find(consumer, stream)
                return stored === undefined ? null : { ...stored }
            })
        ),
        advance: vi.fn(
            (
                input: Parameters<
                    EventConsumerCursorRepositoryShape['advance']
                >[0]
            ) =>
                Effect.sync(() => {
                    const stored = find(input.consumer, input.stream)
                    if (stored === undefined) {
                        if (
                            input.previous.lastOutboxId !== null ||
                            input.previous.lastCreatedAt !== null
                        )
                            return false
                        cursors.set(key(input.consumer, input.stream), {
                            consumer: input.consumer,
                            stream: input.stream,
                            lastOutboxId: input.next.outboxId,
                            lastCreatedAt: input.next.createdAt,
                            lastEventId: input.next.eventId,
                            deliveredCount: input.delivered === false ? 0 : 1,
                            failureCount: 0,
                            lastError: null,
                            lastFailureAt: null,
                            deadLetterCount:
                                input.deadLettered === true ? 1 : 0,
                            updatedAt: new Date(),
                        })
                    } else {
                        const samePosition =
                            stored.lastOutboxId ===
                                input.previous.lastOutboxId &&
                            (stored.lastCreatedAt?.getTime() ?? null) ===
                                (input.previous.lastCreatedAt?.getTime() ??
                                    null)
                        if (!samePosition) return false
                        stored.lastOutboxId = input.next.outboxId
                        stored.lastCreatedAt = input.next.createdAt
                        stored.lastEventId = input.next.eventId
                        if (input.delivered !== false)
                            stored.deliveredCount += 1
                        if (input.deadLettered === true)
                            stored.deadLetterCount += 1
                        stored.failureCount = 0
                        stored.updatedAt = new Date()
                    }
                    advances.push({
                        consumer: input.consumer,
                        from: input.previous.lastOutboxId,
                        to: input.next.outboxId,
                        deadLettered: input.deadLettered === true,
                    })
                    return true
                })
        ),
        recordFailure: vi.fn(
            (
                consumer: string,
                stream: string,
                input: { attempts: number; error: string }
            ) =>
                Effect.sync(() => {
                    const stored = find(consumer, stream)
                    if (stored === undefined) {
                        // An upsert in the real repository: a consumer failing on its first event
                        // must persist its attempt budget, or it could never dead-letter.
                        cursors.set(key(consumer, stream), {
                            consumer,
                            stream,
                            lastOutboxId: null,
                            lastCreatedAt: null,
                            lastEventId: null,
                            deliveredCount: 0,
                            failureCount: input.attempts,
                            lastError: input.error,
                            lastFailureAt: new Date(),
                            deadLetterCount: 0,
                            updatedAt: new Date(),
                        })
                        failures.push({ consumer, attempts: input.attempts })
                        return
                    }
                    stored.failureCount = input.attempts
                    stored.lastError = input.error
                    stored.lastFailureAt = new Date()
                    failures.push({ consumer, attempts: input.attempts })
                })
        ),
        deadLetter: vi.fn((input: FakeDeadLetter) =>
            Effect.sync(() => {
                if (
                    deadLetters.some(
                        (existing) =>
                            existing.consumer === input.consumer &&
                            existing.outboxId === input.outboxId
                    )
                )
                    return
                deadLetters.push(input)
            })
        ),
        deadLetters: vi.fn((consumer: string, limit: number) =>
            Effect.succeed(
                deadLetters
                    .filter((letter) => letter.consumer === consumer)
                    .slice(-limit)
                    .reverse() as never
            )
        ),
        rewind: vi.fn(
            (
                consumer: string,
                stream: string,
                position: { outboxId: string; createdAt: Date } | null
            ) =>
                Effect.sync(() => {
                    const stored = find(consumer, stream)
                    if (stored === undefined) {
                        cursors.set(key(consumer, stream), {
                            consumer,
                            stream,
                            lastOutboxId: position?.outboxId ?? null,
                            lastCreatedAt: position?.createdAt ?? null,
                            lastEventId: null,
                            deliveredCount: 0,
                            failureCount: 0,
                            lastError: null,
                            lastFailureAt: null,
                            deadLetterCount: 0,
                            updatedAt: new Date(),
                        })
                        return
                    }
                    stored.lastOutboxId = position?.outboxId ?? null
                    stored.lastCreatedAt = position?.createdAt ?? null
                    stored.lastEventId = null
                    stored.failureCount = 0
                    stored.lastError = null
                    stored.lastFailureAt = null
                })
        ),
        list: vi.fn(() => Effect.succeed([...cursors.values()] as never)),
        lag: vi.fn(() => Effect.succeed([] as never)),
    }

    return {
        repository: repository as unknown as EventConsumerCursorRepositoryShape,
        repositoryMock: repository,
        cursors,
        deadLetters,
        advances,
        failures,
        find,
        seed: (cursor: Partial<FakeCursor> & { consumer: string }) => {
            const stream = cursor.stream ?? '*'
            cursors.set(key(cursor.consumer, stream), {
                consumer: cursor.consumer,
                stream,
                lastOutboxId: cursor.lastOutboxId ?? null,
                lastCreatedAt: cursor.lastCreatedAt ?? null,
                lastEventId: cursor.lastEventId ?? null,
                deliveredCount: cursor.deliveredCount ?? 0,
                failureCount: cursor.failureCount ?? 0,
                lastError: cursor.lastError ?? null,
                lastFailureAt: cursor.lastFailureAt ?? null,
                deadLetterCount: cursor.deadLetterCount ?? 0,
                updatedAt: new Date(),
            })
        },
    }
}

async function registryWith(
    handlers: Record<string, () => Effect.Effect<void, unknown>>
): Promise<EventConsumerRegistry['Service']> {
    const registry = new EventConsumerRegistry.live()
    for (const [name, handle] of Object.entries(handlers)) {
        await Effect.runPromise(registry.register({ name, handle }))
    }
    return registry as EventConsumerRegistry['Service']
}

function createCatchUp(
    consumers: EventConsumerRegistry['Service'],
    outbox: LocalEventOutboxRepositoryShape,
    cursors: EventConsumerCursorRepositoryShape
) {
    return new OutboxConsumerCatchUp.live(consumers, outbox, cursors)
}

describe('OutboxConsumerCatchUp', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('resumes from the stored cursor after a restart and does not re-deliver a marked event', async () => {
        const rows = [row(1), row(2), row(3)]
        const outbox = createOutboxMock(rows)
        const cursors = createCursorMock()
        const seen: string[] = []
        const consumers = await registryWith({
            audit: () =>
                Effect.sync(() => {
                    seen.push('audit')
                }),
        })

        // Row 1 was dispatched to `audit` by a process that died before it could store a cursor.
        outbox.mark(rows[0]!.id, 'audit')

        const first = await Effect.runPromise(
            createCatchUp(
                consumers,
                outbox.repository,
                cursors.repository
            ).catchUpConsumer('audit')
        )

        // Row 1 is skipped because its marker exists; rows 2 and 3 are delivered.
        expect(first.delivered).toBe(2)
        expect(seen).toHaveLength(2)
        expect(
            outbox.repositoryMock.markConsumerDelivered
        ).toHaveBeenCalledTimes(2)
        expect(
            outbox.repositoryMock.markConsumerDelivered
        ).not.toHaveBeenCalledWith(rows[0]!.id, 'audit')
        expect(cursors.find('audit', '*')?.lastOutboxId).toBe(rows[2]!.id)

        // A restart constructs a fresh service over the SAME durable state: it resumes, not replays.
        const restarted = await Effect.runPromise(
            createCatchUp(
                consumers,
                outbox.repository,
                cursors.repository
            ).catchUpConsumer('audit')
        )

        expect(restarted).toMatchObject({
            delivered: 0,
            failed: 0,
            deadLettered: 0,
            lag: 0,
        })
        expect(seen).toHaveLength(2)
    })

    it('keeps the cursor and retries a failure, then dead-letters it after the budget', async () => {
        const rows = [row(1)]
        const outbox = createOutboxMock(rows)
        const cursors = createCursorMock()
        const consumers = await registryWith({
            notifications: () => Effect.fail(new Error('smtp down')),
        })
        const service = createCatchUp(
            consumers,
            outbox.repository,
            cursors.repository
        )

        for (let attempt = 1; attempt < MAX_DELIVERY_ATTEMPTS; attempt += 1) {
            const result = await Effect.runPromise(
                service.catchUpConsumer('notifications')
            )

            expect(result.failed).toBe(1)
            expect(result.deadLettered).toBe(0)
            // Still at the failing event: no advance, one recorded attempt.
            expect(result.lag).toBe(1)
            expect(cursors.find('notifications', '*')?.lastOutboxId).toBeNull()
            expect(cursors.find('notifications', '*')?.lastError).toContain(
                'smtp down'
            )
            expect(cursors.failures.at(-1)?.attempts).toBe(attempt)
            expect(cursors.deadLetters).toEqual([])
        }

        // The last attempt spends the budget: the event is preserved and the cursor steps over it.
        const final = await Effect.runPromise(
            service.catchUpConsumer('notifications')
        )

        expect(final.failed).toBe(1)
        expect(final.deadLettered).toBe(1)
        expect(cursors.deadLetters).toHaveLength(1)
        expect(cursors.deadLetters[0]).toMatchObject({
            consumer: 'notifications',
            outboxId: rows[0]!.id,
            topic: 'deployment.events',
            attempts: MAX_DELIVERY_ATTEMPTS,
        })
        expect(cursors.deadLetters[0]?.error).toContain('smtp down')
        expect(cursors.find('notifications', '*')?.lastOutboxId).toBe(
            rows[0]!.id
        )
        expect(cursors.find('notifications', '*')?.deadLetterCount).toBe(1)
        expect(cursors.find('notifications', '*')?.failureCount).toBe(0)

        // Nothing is due any more: a poison event cannot block the consumer forever.
        const after = await Effect.runPromise(
            service.catchUpConsumer('notifications')
        )
        expect(after.delivered).toBe(0)
        expect(after.deadLettered).toBe(0)
    })

    it('delivers events another process already sent to a consumer that has no cursor', async () => {
        const rows = [row(1, 'sent'), row(2, 'sent')]
        const outbox = createOutboxMock(rows)
        const cursors = createCursorMock()
        const delivered: string[] = []
        const consumers = await registryWith({
            audit: () =>
                Effect.sync(() => {
                    delivered.push('event')
                }),
        })

        const result = await Effect.runPromise(
            createCatchUp(
                consumers,
                outbox.repository,
                cursors.repository
            ).catchUpConsumer('audit')
        )

        expect(result.delivered).toBe(2)
        expect(delivered).toHaveLength(2)
        expect(cursors.find('audit', '*')?.lastOutboxId).toBe(rows[1]!.id)
        expect(cursors.find('audit', '*')?.deliveredCount).toBe(2)
        // The first advance had no previous position: an insert, not an update of a missing row.
        expect(cursors.advances.map(({ from }) => from)).toEqual([
            null,
            rows[0]!.id,
        ])
    })

    it('replays only the named consumer and stays idempotent when a marker exists', async () => {
        const rows = [row(1), row(2)]
        const outbox = createOutboxMock(rows)
        const cursors = createCursorMock()
        const deliveredBy: string[] = []
        const consumers = await registryWith({
            audit: () =>
                Effect.sync(() => {
                    deliveredBy.push('audit')
                }),
            notify: () =>
                Effect.sync(() => {
                    deliveredBy.push('notify')
                }),
        })
        const service = createCatchUp(
            consumers,
            outbox.repository,
            cursors.repository
        )

        // Row 1 was handled (marker). Row 2 was dead-lettered, so it has no marker and the cursor
        // already sits on it. A replay from zero must re-deliver ONLY row 2.
        outbox.mark(rows[0]!.id, 'audit')
        cursors.seed({
            consumer: 'audit',
            lastOutboxId: rows[1]!.id,
            lastCreatedAt: rows[1]!.createdAt,
            deliveredCount: 1,
            deadLetterCount: 1,
        })

        const replayed = await Effect.runPromise(
            service.replay('audit', { from: null })
        )

        expect(replayed).toBe(1)
        expect(deliveredBy).toEqual(['audit'])
        expect(
            outbox.repositoryMock.markConsumerDelivered
        ).toHaveBeenCalledWith(rows[1]!.id, 'audit')
        // The other consumer was not touched: replay is scoped to one name.
        expect(cursors.find('notify', '*')).toBeUndefined()

        // The second replay sees row 2's marker now: skipping, not delivering again.
        const again = await Effect.runPromise(
            service.replay('audit', { from: null })
        )

        expect(again).toBe(0)
        expect(deliveredBy).toEqual(['audit'])
    })
})
