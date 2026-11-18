import { describe, expect, it } from 'vitest'

import {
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

    it('treats an absent policy as the documented keep-5 default', () => {
        expect(retentionLimit(null)).toBe(5)
        expect(retentionLimit(undefined)).toBe(5)
    })

    it('is off (not zero) when autoCleanup is explicitly false', () => {
        expect(
            retentionLimit({ autoCleanup: false, maxSuccessfulDeployments: 3 })
        ).toBeNull()
    })

    it('leaves autoCleanup unset at the default even with a limit', () => {
        expect(
            retentionLimit({ maxSuccessfulDeployments: 3, autoCleanup: undefined })
        ).toBe(3)
    })

    it('floors and never goes below zero', () => {
        expect(retentionLimit({ maxSuccessfulDeployments: 2.9 })).toBe(2)
        expect(retentionLimit({ maxSuccessfulDeployments: -4 })).toBe(0)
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

        expect(selectDeploymentsToPrune(candidates, 3).map((row) => row.id)).toEqual(
            ['3', '2', '1']
        )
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

        expect(selectDeploymentsToPrune(candidates, 1).map((row) => row.id)).toEqual(
            ['2', '1']
        )
    })

    it('is a no-op for a zero limit', () => {
        expect(selectDeploymentsToPrune([run('1', 'success', 1)], 0)).toEqual([])
    })
})
