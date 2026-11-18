import { describe, expect, it } from 'vitest'

import {
    DEFAULT_LOG_RETENTION_DAYS,
    logRetentionCutoff,
    retentionLimit,
    selectDeploymentsToPrune,
    type RetentionCandidate,
} from './deployment-retention.policy'

const run = (
    id: string,
    status: RetentionCandidate['status'],
    hour: number,
    containerImage: string | null = `image-${id}`
): RetentionCandidate => ({
    id,
    status,
    createdAt: new Date(Date.UTC(2026, 0, 1, hour)),
    containerImage,
})

describe('retentionLimit', () => {
    it('defaults to 5 when no limit is set', () => {
        expect(retentionLimit({})).toBe(5)
    })

    it('is 0 when autoCleanup is off', () => {
        expect(
            retentionLimit({ autoCleanup: false, maxSuccessfulDeployments: 3 })
        ).toBe(0)
    })

    it('floors and never goes below zero', () => {
        expect(retentionLimit({ maxSuccessfulDeployments: 2.9 })).toBe(2)
        expect(retentionLimit({ maxSuccessfulDeployments: -4 })).toBe(0)
    })

    it('is 0 for a missing policy', () => {
        expect(retentionLimit(null)).toBe(0)
    })
})

describe('selectDeploymentsToPrune', () => {
    it('keeps the newest N successes and prunes the older terminal runs', () => {
        // newest-first, as the repository returns them
        const candidates = [
            run('6', 'success', 6),
            run('5', 'success', 5),
            run('4', 'success', 4),
            run('3', 'success', 3),
            run('2', 'failed', 2),
            run('1', 'success', 1),
        ]

        expect(
            selectDeploymentsToPrune(candidates, 3).map((row) => row.id)
        ).toEqual(['3', '2', '1'])
    })

    it('leaves exactly N records after six successes (done-when)', () => {
        const candidates = [6, 5, 4, 3, 2, 1].map((hour) =>
            run(String(hour), 'success', hour)
        )

        const pruned = selectDeploymentsToPrune(candidates, 3)

        expect(pruned.map((row) => row.id)).toEqual(['3', '2', '1'])
        expect(candidates.length - pruned.length).toBe(3)
    })

    it('does nothing while fewer than N successes exist', () => {
        const candidates = [run('2', 'success', 2), run('1', 'failed', 1)]

        expect(selectDeploymentsToPrune(candidates, 3)).toEqual([])
    })

    it('never prunes a non-terminal run', () => {
        const candidates = [
            run('4', 'success', 4),
            run('3', 'deploying', 3),
            run('2', 'success', 2),
            run('1', 'success', 1),
        ]

        expect(
            selectDeploymentsToPrune(candidates, 1).map((row) => row.id)
        ).toEqual(['2', '1'])
    })

    it('is a no-op for a zero limit', () => {
        expect(selectDeploymentsToPrune([run('1', 'success', 1)], 0)).toEqual(
            []
        )
    })
})

describe('log retention cutoff (DEPLOY-055)', () => {
    const now = new Date(Date.UTC(2026, 5, 1))

    it('uses the project autoCleanupDays', () => {
        expect(logRetentionCutoff({ autoCleanupDays: 7 }, now)).toEqual(
            new Date(Date.UTC(2026, 5, 1) - 7 * 24 * 60 * 60 * 1000)
        )
    })

    it('falls back to the default for an unset or unusable value', () => {
        const expected = new Date(
            now.getTime() - DEFAULT_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000
        )

        expect(logRetentionCutoff(null, now)).toEqual(expected)
        expect(logRetentionCutoff({ autoCleanupDays: 0 }, now)).toEqual(
            expected
        )
        expect(logRetentionCutoff({ autoCleanupDays: 'soon' }, now)).toEqual(
            expected
        )
    })
})
