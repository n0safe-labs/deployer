import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
    LocalEventOutboxRepository,
    retryDelayMs,
} from './local-event-outbox.repository'

type RetrySet = {
    nextRetryAt?: Date
}

/**
 * The scheduleRetry path writes one `.set(...)` and reads one returned id.
 * A tiny chain double keeps the delay range observable without a database.
 */
function captureRetry(random: () => number) {
    const sets: RetrySet[] = []
    const db = {
        update: () => ({
            set: (values: RetrySet) => {
                sets.push(values)
                return {
                    where: () => ({
                        returning: () => Promise.resolve([{ id: 'outbox-1' }]),
                    }),
                }
            },
        }),
    }
    const repository = new LocalEventOutboxRepository.live(
        { db } as never,
        random
    )
    return { repository, sets }
}

describe('LocalEventOutboxRepository retry delay', () => {
    afterEach(() => {
        vi.useRealTimers()
    })

    it('jitters the first retry between 50 % and 100 % of the backoff', async () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date(1_000_000))

        const lower = captureRetry(() => 0)
        await Effect.runPromise(
            lower.repository.scheduleRetry('outbox-1', 1, 8)
        )
        expect(lower.sets[0]?.nextRetryAt?.getTime()).toBe(1_000_500)

        const upper = captureRetry(() => 1)
        await Effect.runPromise(
            upper.repository.scheduleRetry('outbox-1', 1, 8)
        )
        expect(upper.sets[0]?.nextRetryAt?.getTime()).toBe(1_001_000)
    })

    it('caps the retry at 60 s and applies the same jitter there', () => {
        expect(retryDelayMs(8, () => 0)).toBe(30_000)
        expect(retryDelayMs(8, () => 1)).toBe(60_000)
        expect(retryDelayMs(20, () => 0.5)).toBe(45_000)
    })

    it('keeps the delay non-negative and bounded for every attempt', () => {
        for (const attempt of [1, 2, 3, 8, 50]) {
            const delay = retryDelayMs(attempt, () => 0.5)
            expect(delay).toBeGreaterThan(0)
            expect(delay).toBeLessThanOrEqual(60_000)
        }
    })
})
