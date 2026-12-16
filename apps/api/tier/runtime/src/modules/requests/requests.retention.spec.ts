import { describe, expect, it } from 'vitest'

import {
    requestPrunePlan,
    resolveRequestRetention,
    retentionCutoff,
    type StoredRequestRetentionPolicy,
} from './requests.retention'
import {
    REQUEST_EVENT_MAX_ROWS,
    REQUEST_EVENT_RETENTION_DAYS,
} from './requests.types'

const DAY_MS = 24 * 60 * 60 * 1000

function policy(
    overrides: Partial<StoredRequestRetentionPolicy> = {}
): StoredRequestRetentionPolicy {
    return {
        enabled: true,
        retentionDays: 30,
        retentionHours: null,
        maxRows: null,
        ...overrides,
    }
}

describe('retentionCutoff', () => {
    it('keeps exactly the configured number of days', () => {
        expect(
            retentionCutoff(new Date('2026-12-08T12:00:00.000Z')).toISOString()
        ).toBe('2026-12-01T12:00:00.000Z')
        expect(REQUEST_EVENT_RETENTION_DAYS).toBe(7)
    })

    it('accepts a shorter explicit window for a test or a policy change', () => {
        expect(
            retentionCutoff(
                new Date('2026-12-08T12:00:00.000Z'),
                1
            ).toISOString()
        ).toBe('2026-12-07T12:00:00.000Z')
    })
})

describe('resolveRequestRetention', () => {
    it('uses the documented default when no policy row exists', () => {
        expect(resolveRequestRetention(null)).toEqual({
            enabled: true,
            usable: true,
            retentionDays: REQUEST_EVENT_RETENTION_DAYS,
            maxRows: REQUEST_EVENT_MAX_ROWS,
            source: 'default',
            configurationError: null,
        })
    })

    it('uses a valid stored row and keeps the default row cap when maxRows is null', () => {
        expect(resolveRequestRetention(policy())).toEqual({
            enabled: true,
            usable: true,
            retentionDays: 30,
            maxRows: REQUEST_EVENT_MAX_ROWS,
            source: 'policy',
            configurationError: null,
        })
    })

    it('accepts a positive integer maxRows and falls back to the default otherwise', () => {
        expect(
            resolveRequestRetention(policy({ maxRows: 50_000 })).maxRows
        ).toBe(50_000)
        for (const maxRows of [0, -1, 2.5]) {
            expect(resolveRequestRetention(policy({ maxRows })).maxRows).toBe(
                REQUEST_EVENT_MAX_ROWS
            )
        }
    })

    it('parks pruning when the stored row is disabled', () => {
        expect(resolveRequestRetention(policy({ enabled: false }))).toEqual({
            enabled: false,
            usable: true,
            retentionDays: null,
            maxRows: REQUEST_EVENT_MAX_ROWS,
            source: 'policy',
            configurationError: null,
        })
    })

    it('rejects days outside 1..3650 without clamping', () => {
        for (const retentionDays of [0, -1, 3_651, 2.5, Number.NaN]) {
            const resolved = resolveRequestRetention(policy({ retentionDays }))
            expect(resolved.enabled).toBe(true)
            expect(resolved.usable).toBe(false)
            expect(resolved.retentionDays).toBeNull()
            expect(resolved.configurationError).toContain(
                'retention_policies.request_events'
            )
            expect(resolved.configurationError).toContain('retention_days')
        }
    })

    it('rejects retentionHours for request_events', () => {
        const resolved = resolveRequestRetention(policy({ retentionHours: 12 }))
        expect(resolved.usable).toBe(false)
        expect(resolved.retentionDays).toBeNull()
        expect(resolved.configurationError).toContain(
            'retention_policies.request_events'
        )
        expect(resolved.configurationError).toContain('retention_hours')
    })

    it('accepts the exact bounds 1 and 3650', () => {
        expect(
            resolveRequestRetention(policy({ retentionDays: 1 })).usable
        ).toBe(true)
        expect(
            resolveRequestRetention(policy({ retentionDays: 3_650 })).usable
        ).toBe(true)
    })
})

describe('requestPrunePlan', () => {
    const now = new Date('2026-12-08T12:00:00.000Z')

    it('plans age cutoff and row cap for a valid policy', () => {
        const plan = requestPrunePlan(
            now,
            resolveRequestRetention(policy({ retentionDays: 2, maxRows: 123 }))
        )
        expect(plan.enabled).toBe(true)
        expect(plan.cutoff?.toISOString()).toBe(
            new Date(now.getTime() - 2 * DAY_MS).toISOString()
        )
        expect(plan.maxRows).toBe(123)
    })

    it('skips every delete when disabled, including the row cap', () => {
        const plan = requestPrunePlan(
            now,
            resolveRequestRetention(policy({ enabled: false }))
        )
        expect(plan).toEqual({
            enabled: false,
            cutoff: null,
            maxRows: REQUEST_EVENT_MAX_ROWS,
        })
    })

    it('skips every delete when the policy is unusable', () => {
        const plan = requestPrunePlan(
            now,
            resolveRequestRetention(policy({ retentionDays: 3_651 }))
        )
        expect(plan).toEqual({
            enabled: false,
            cutoff: null,
            maxRows: REQUEST_EVENT_MAX_ROWS,
        })
    })
})
