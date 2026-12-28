import { describe, expect, it } from 'vitest'

import {
    DEFAULT_LEASE_DURATION_SEC,
    DEFAULT_RETRY_DELAY_MS,
    MAINTENANCE_INTERVAL_MS,
    MAX_RETRY_DELAY_MS,
    PRUNE_BATCH_SIZE,
    TERMINAL_RETENTION_MS,
    exponentialBackoffMs,
    isTerminalStatus,
    scheduleIdempotencyKey,
    toScheduleSpec,
} from './job-queue.policy'

describe('job queue policy', () => {
    it('exposes the stable queue tunables', () => {
        expect(DEFAULT_LEASE_DURATION_SEC).toBe(60)
        expect(DEFAULT_RETRY_DELAY_MS).toBe(1000)
        expect(MAX_RETRY_DELAY_MS).toBe(300_000)
        expect(TERMINAL_RETENTION_MS).toBe(7 * 24 * 60 * 60 * 1000)
        expect(PRUNE_BATCH_SIZE).toBe(500)
        expect(MAINTENANCE_INTERVAL_MS).toBe(5000)
    })

    it('grows retry backoff exponentially from one second and caps it', () => {
        expect(exponentialBackoffMs(1)).toBe(1_000)
        expect(exponentialBackoffMs(2)).toBe(2_000)
        expect(exponentialBackoffMs(3)).toBe(4_000)
        expect(exponentialBackoffMs(10)).toBe(300_000)
        expect(exponentialBackoffMs(100)).toBe(MAX_RETRY_DELAY_MS)
    })

    it('honours an explicit retry delay override', () => {
        expect(exponentialBackoffMs(5, 0)).toBe(0)
        expect(exponentialBackoffMs(5, 42)).toBe(42)
        expect(exponentialBackoffMs(5, 999_999)).toBe(999_999)
    })

    it('builds a deterministic schedule idempotency key', () => {
        expect(
            scheduleIdempotencyKey(
                'sched-1',
                new Date('2026-01-01T00:00:00.000Z')
            )
        ).toBe('schedule:sched-1:2026-01-01T00:00:00.000Z')
    })

    it('maps cron specs with an optional timezone and interval specs without one', () => {
        expect(toScheduleSpec('cron', '*/5 * * * *', 'Europe/Paris')).toEqual({
            kind: 'cron',
            expression: '*/5 * * * *',
            timezone: 'Europe/Paris',
        })
        expect(toScheduleSpec('cron', '*/5 * * * *')).toEqual({
            kind: 'cron',
            expression: '*/5 * * * *',
        })
        expect(toScheduleSpec('cron', '*/5 * * * *', null)).not.toHaveProperty(
            'timezone'
        )
        expect(toScheduleSpec('interval', '15m', 'UTC')).toEqual({
            kind: 'interval',
            expression: '15m',
        })
    })

    it('identifies terminal job statuses', () => {
        expect(isTerminalStatus('succeeded')).toBe(true)
        expect(isTerminalStatus('failed')).toBe(true)
        expect(isTerminalStatus('cancelled')).toBe(true)
        expect(isTerminalStatus('dead_lettered')).toBe(true)
        expect(isTerminalStatus('queued')).toBe(false)
        expect(isTerminalStatus('running')).toBe(false)
    })
})
