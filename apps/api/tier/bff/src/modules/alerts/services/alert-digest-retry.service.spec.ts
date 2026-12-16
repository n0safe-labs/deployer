import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import type { NotificationDispatcherShape } from '@deployer/shared/core/modules/notifications/dispatcher/dispatcher'

import {
    ALERT_DIGEST_RETRY_BASE_DELAY_MS,
    ALERT_DIGEST_RETRY_MAX_ATTEMPTS,
    ALERT_DIGEST_RETRY_MAX_DELAY_MS,
    digestEventIdForRows,
    digestRetryDelayMs,
    flushAlertDigestRetries,
    type AlertDigestRetryRepository,
} from './alert-digest-retry.service'

import type {
    AlertDigestQueueRow,
    AlertDigestRetryOutcomeInput,
    AlertDigestRetryStateRow,
} from '../repositories/alert-evaluator.repository'

const NOW = new Date('2026-12-15T12:00:00.000Z')

function queueRow(
    overrides: Partial<AlertDigestQueueRow> = {}
): AlertDigestQueueRow {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        userId: 'user-1',
        channelId: '22222222-2222-4222-8222-222222222222',
        eventId: '33333333-3333-4333-8333-333333333333',
        eventType: 'deployment.failed',
        severity: 'critical',
        title: 'Deployment failed',
        body: 'body',
        resourceKey: 'deployment:1',
        projectId: null,
        link: null,
        occurredAt: NOW,
        dueAt: NOW,
        status: 'pending',
        attempts: 0,
        lastError: null,
        deliveredAt: null,
        createdAt: NOW,
        ...overrides,
    }
}

function retryRow(
    overrides: Partial<AlertDigestRetryStateRow> = {}
): AlertDigestRetryStateRow {
    return {
        id: '44444444-4444-4444-8444-444444444444',
        digestQueueId: '11111111-1111-4111-8111-111111111111',
        userId: 'user-1',
        channelId: '22222222-2222-4222-8222-222222222222',
        eventId: '33333333-3333-4333-8333-333333333333',
        attempts: 0,
        maxAttempts: ALERT_DIGEST_RETRY_MAX_ATTEMPTS,
        status: 'retrying',
        nextAttemptAt: NOW,
        lastError: null,
        deadLetteredAt: null,
        deliveredAt: null,
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function makeState(initialRows: readonly AlertDigestQueueRow[] = [queueRow()]) {
    const queue = new Map(initialRows.map((row) => [row.id, { ...row }]))
    const retries = new Map<string, AlertDigestRetryStateRow>()
    const outcomes: AlertDigestRetryOutcomeInput[] = []
    const repository: AlertDigestRetryRepository = {
        listDueDigestQueueRows: (at, limit) =>
            Effect.succeed(
                [...queue.values()]
                    .filter(
                        (row) =>
                            row.status === 'pending' &&
                            row.dueAt.getTime() <= at.getTime()
                    )
                    .slice(0, limit)
            ),
        listDigestRetryRows: (queueIds) =>
            Effect.succeed(
                queueIds
                    .map((id) => retries.get(id))
                    .filter(
                        (row): row is AlertDigestRetryStateRow =>
                            row !== undefined
                    )
            ),
        findDigestChannel: () =>
            Effect.succeed({
                id: '22222222-2222-4222-8222-222222222222',
            }),
        persistDigestRetryOutcome: (input) =>
            Effect.sync(() => {
                outcomes.push(input)
                for (const id of input.queueIds) {
                    const row = queue.get(id)
                    if (row === undefined) continue
                    const next: AlertDigestQueueRow = {
                        ...row,
                        status: input.queueStatus,
                        attempts: input.attempts,
                        lastError: input.lastError,
                        dueAt: input.queueDueAt ?? row.dueAt,
                        deliveredAt:
                            input.queueStatus === 'delivered'
                                ? input.now
                                : row.deliveredAt,
                    }
                    queue.set(id, next)
                    const existing = retries.get(id)
                    retries.set(id, {
                        ...retryRow({
                            digestQueueId: id,
                            userId: row.userId,
                            channelId: row.channelId,
                            eventId: row.eventId,
                        }),
                        ...(existing ?? {}),
                        attempts: input.attempts,
                        maxAttempts: input.maxAttempts,
                        status: input.status,
                        nextAttemptAt: input.nextAttemptAt,
                        lastError: input.lastError,
                        deadLetteredAt:
                            input.status === 'dead_letter' ? input.now : null,
                        deliveredAt:
                            input.status === 'delivered' ? input.now : null,
                        updatedAt: input.now,
                    })
                }
            }),
    }
    return { repository, outcomes, queue, retries }
}

function dispatcherOf(outcome: {
    readonly delivered: boolean
    readonly error?: string
}) {
    const send = vi.fn()
    const dispatcher = {
        handle: () => Effect.void,
        dispatchAlert: () => Effect.void,
        testChannel: () => Effect.succeed({ delivered: true }),
        deliverToChannel: (input: { readonly eventId: string }) => {
            send(input)
            return Effect.succeed(outcome)
        },
    } as unknown as NotificationDispatcherShape
    return { dispatcher, send }
}

const run = <A>(effect: Effect.Effect<A, unknown, DatabasePort>): Promise<A> =>
    Effect.runPromise(
        effect.pipe(Effect.provideService(DatabasePort, { db: {} } as never))
    )

describe('digest retry backoff math', () => {
    it('uses exponential backoff capped at the maximum delay', () => {
        expect(digestRetryDelayMs(1)).toBe(ALERT_DIGEST_RETRY_BASE_DELAY_MS)
        expect(digestRetryDelayMs(2)).toBe(ALERT_DIGEST_RETRY_BASE_DELAY_MS * 2)
        expect(digestRetryDelayMs(3)).toBe(ALERT_DIGEST_RETRY_BASE_DELAY_MS * 4)
        expect(digestRetryDelayMs(50)).toBe(ALERT_DIGEST_RETRY_MAX_DELAY_MS)
    })

    it('derives a deterministic UUID event id from sorted queue rows', () => {
        const first = digestEventIdForRows([{ id: 'b' }, { id: 'a' }])
        const second = digestEventIdForRows([{ id: 'a' }, { id: 'b' }])
        expect(first).toBe(second)
        expect(first).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
        )
        expect(digestEventIdForRows([{ id: 'a' }])).not.toBe(first)
    })
})

describe('flushAlertDigestRetries', () => {
    it('delivers a due digest once, persists attempt/delivered state and never resends', async () => {
        const state = makeState()
        const { dispatcher, send } = dispatcherOf({ delivered: true })
        const result = await run(
            flushAlertDigestRetries({
                at: NOW,
                repository: state.repository,
                dispatcher,
            })
        )
        expect(result).toEqual({
            processed: 1,
            delivered: 1,
            retried: 0,
            deadLettered: 0,
        })
        expect(send).toHaveBeenCalledTimes(1)
        expect(state.outcomes[0]).toMatchObject({
            attempts: 1,
            status: 'delivered',
            queueStatus: 'delivered',
            lastError: null,
        })
        expect(
            state.queue.get('11111111-1111-4111-8111-111111111111')?.status
        ).toBe('delivered')
        const again = await run(
            flushAlertDigestRetries({
                at: new Date(NOW.getTime() + 60_000),
                repository: state.repository,
                dispatcher,
            })
        )
        expect(again.processed).toBe(0)
        expect(send).toHaveBeenCalledTimes(1)
    })

    it('persists retry attempt, exponential backoff cap and terminal dead-letter after max attempts', async () => {
        const state = makeState()
        const { dispatcher, send } = dispatcherOf({
            delivered: false,
            error: 'smtp unavailable',
        })
        let at = NOW
        const delays: number[] = []
        for (
            let attempt = 1;
            attempt <= ALERT_DIGEST_RETRY_MAX_ATTEMPTS;
            attempt += 1
        ) {
            const result = await run(
                flushAlertDigestRetries({
                    at,
                    repository: state.repository,
                    dispatcher,
                })
            )
            if (attempt < ALERT_DIGEST_RETRY_MAX_ATTEMPTS) {
                expect(result.retried).toBe(1)
                const outcome = state.outcomes.at(-1)
                expect(outcome).toMatchObject({
                    attempts: attempt,
                    status: 'retrying',
                    queueStatus: 'pending',
                    lastError: 'smtp unavailable',
                })
                const delay =
                    (outcome?.nextAttemptAt.getTime() ?? 0) - at.getTime()
                delays.push(delay)
                at = outcome?.nextAttemptAt ?? at
            } else {
                expect(result.deadLettered).toBe(1)
                expect(state.outcomes.at(-1)).toMatchObject({
                    attempts: ALERT_DIGEST_RETRY_MAX_ATTEMPTS,
                    status: 'dead_letter',
                    queueStatus: 'failed',
                    lastError: 'smtp unavailable',
                })
            }
        }
        expect(send).toHaveBeenCalledTimes(ALERT_DIGEST_RETRY_MAX_ATTEMPTS)
        expect(delays).toEqual([
            ALERT_DIGEST_RETRY_BASE_DELAY_MS,
            ALERT_DIGEST_RETRY_BASE_DELAY_MS * 2,
            ALERT_DIGEST_RETRY_BASE_DELAY_MS * 4,
            ALERT_DIGEST_RETRY_BASE_DELAY_MS * 8,
        ])
        // Event id is stable across every retry of the same queue group.
        const eventIds = new Set(
            send.mock.calls.map(
                (call) => (call[0] as { eventId: string }).eventId
            )
        )
        expect(eventIds.size).toBe(1)
        const afterDead = await run(
            flushAlertDigestRetries({
                at: new Date(at.getTime() + 86_400_000),
                repository: state.repository,
                dispatcher,
            })
        )
        expect(afterDead.processed).toBe(0)
        expect(send).toHaveBeenCalledTimes(ALERT_DIGEST_RETRY_MAX_ATTEMPTS)
    })

    it('dead-letters a row already at the attempt cap without sending', async () => {
        const state = makeState()
        state.retries.set(
            '11111111-1111-4111-8111-111111111111',
            retryRow({ attempts: 5 })
        )
        const { dispatcher, send } = dispatcherOf({ delivered: true })
        const result = await run(
            flushAlertDigestRetries({
                at: NOW,
                repository: state.repository,
                dispatcher,
            })
        )
        expect(result.deadLettered).toBe(1)
        expect(send).not.toHaveBeenCalled()
        expect(state.outcomes.at(-1)).toMatchObject({
            status: 'dead_letter',
            queueStatus: 'failed',
            lastError: 'digest retry attempts exhausted',
        })
    })
})
