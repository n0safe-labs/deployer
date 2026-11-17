import { describe, expect, it } from 'vitest'

import { rollbackCandidatesFor } from './rollback-candidates'

const row = (
    id: string,
    serviceId: string,
    status: string,
    createdAt: string
) => ({ id, serviceId, status, createdAt })

describe('rollbackCandidatesFor', () => {
    it('lists every earlier successful run of the same service, newest first', () => {
        const deployments = [
            row('a', 'svc', 'success', '2026-01-01T00:00:00Z'),
            row('b', 'svc', 'failed', '2026-01-02T00:00:00Z'),
            row('c', 'svc', 'success', '2026-01-03T00:00:00Z'),
            row('d', 'svc', 'success', '2026-01-04T00:00:00Z'),
            row('e', 'other', 'success', '2026-01-05T00:00:00Z'),
        ]

        expect(rollbackCandidatesFor(deployments, 'd').map((x) => x.id)).toEqual(
            ['c', 'a']
        )
    })

    it('never crosses the clicked row, a later run, a failure or a missing row', () => {
        const deployments = [
            row('a', 'svc', 'success', '2026-01-01T00:00:00Z'),
            row('b', 'svc', 'cancelled', '2026-01-02T00:00:00Z'),
            row('c', 'svc', 'success', '2026-01-03T00:00:00Z'),
        ]

        expect(rollbackCandidatesFor(deployments, 'a')).toEqual([])
        expect(rollbackCandidatesFor(deployments, 'missing')).toEqual([])
        expect(rollbackCandidatesFor(deployments, null)).toEqual([])
    })

    it('does not select an unparseable timestamp', () => {
        const deployments = [
            row('a', 'svc', 'success', 'not-a-date'),
            row('b', 'svc', 'success', '2026-01-02T00:00:00Z'),
        ]

        expect(rollbackCandidatesFor(deployments, 'b')).toEqual([])
    })
})
