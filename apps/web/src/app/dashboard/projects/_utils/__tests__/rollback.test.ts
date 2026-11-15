import { describe, expect, it } from 'vitest'

import { resolveRollbackTarget, type RollbackCandidate } from '../rollback'

const row = (
    id: string,
    serviceId: string,
    status: string,
    createdAt: string
): RollbackCandidate => ({ id, serviceId, status, createdAt })

describe('resolveRollbackTarget', () => {
    it('picks the newest earlier successful run of the same service', () => {
        const deployments = [
            row('a', 'svc', 'success', '2026-01-01T00:00:00Z'),
            row('b', 'svc', 'failed', '2026-01-02T00:00:00Z'),
            row('c', 'svc', 'success', '2026-01-03T00:00:00Z'),
            row('d', 'svc', 'success', '2026-01-04T00:00:00Z'),
        ]

        expect(resolveRollbackTarget(deployments, 'd')?.id).toBe('c')
        expect(resolveRollbackTarget(deployments, 'c')?.id).toBe('a')
    })

    it('never crosses services, never takes a later run, never takes a failure', () => {
        const deployments = [
            row('a', 'svc', 'success', '2026-01-01T00:00:00Z'),
            row('b', 'other', 'success', '2026-01-02T00:00:00Z'),
            row('c', 'svc', 'cancelled', '2026-01-03T00:00:00Z'),
            row('d', 'svc', 'success', '2026-01-05T00:00:00Z'),
        ]

        expect(resolveRollbackTarget(deployments, 'd')?.id).toBe('a')
    })

    it('answers null when there is nothing older to restore', () => {
        const deployments = [
            row('a', 'svc', 'failed', '2026-01-01T00:00:00Z'),
            row('b', 'svc', 'success', '2026-01-02T00:00:00Z'),
        ]

        expect(resolveRollbackTarget(deployments, 'b')).toBeNull()
        expect(resolveRollbackTarget(deployments, 'missing')).toBeNull()
        expect(resolveRollbackTarget(deployments, null)).toBeNull()
    })

    it('tolerates an unparseable timestamp without selecting it', () => {
        const deployments = [
            row('a', 'svc', 'success', 'not-a-date'),
            row('b', 'svc', 'success', '2026-01-02T00:00:00Z'),
        ]

        expect(resolveRollbackTarget(deployments, 'b')).toBeNull()
    })
})
