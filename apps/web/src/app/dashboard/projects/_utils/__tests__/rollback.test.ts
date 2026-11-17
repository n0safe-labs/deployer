import { describe, expect, it } from 'vitest'

import { resolveRollbackTarget, type RollbackCandidate } from '../rollback'

const row = (
    id: string,
    serviceId: string,
    environment: string | null,
    status: string,
    createdAt: string
): RollbackCandidate => ({ id, serviceId, environment, status, createdAt })

describe('resolveRollbackTarget', () => {
    it('picks the newest earlier successful run of the same service and environment', () => {
        const deployments = [
            row('a', 'svc', 'production', 'success', '2026-01-01T00:00:00Z'),
            row('b', 'svc', 'production', 'failed', '2026-01-02T00:00:00Z'),
            row('c', 'svc', 'production', 'success', '2026-01-03T00:00:00Z'),
            row('d', 'svc', 'production', 'success', '2026-01-04T00:00:00Z'),
        ]

        expect(resolveRollbackTarget(deployments, 'd')?.id).toBe('c')
        expect(resolveRollbackTarget(deployments, 'c')?.id).toBe('a')
    })

    it('never crosses services or environments, never takes a later run, never takes a failure', () => {
        const deployments = [
            row('a', 'svc', 'production', 'success', '2026-01-01T00:00:00Z'),
            row('b', 'other', 'production', 'success', '2026-01-02T00:00:00Z'),
            row('c', 'svc', 'staging', 'success', '2026-01-03T00:00:00Z'),
            row('d', 'svc', 'production', 'cancelled', '2026-01-04T00:00:00Z'),
            row('e', 'svc', 'production', 'success', '2026-01-05T00:00:00Z'),
        ]

        expect(resolveRollbackTarget(deployments, 'e')?.id).toBe('a')
    })

    it('answers null when the environment was not recorded', () => {
        const deployments = [
            row('a', 'svc', null, 'success', '2026-01-01T00:00:00Z'),
            row('b', 'svc', null, 'success', '2026-01-02T00:00:00Z'),
        ]

        expect(resolveRollbackTarget(deployments, 'b')).toBeNull()
    })

    it('answers null when there is nothing older to restore', () => {
        const deployments = [
            row('a', 'svc', 'production', 'failed', '2026-01-01T00:00:00Z'),
            row('b', 'svc', 'production', 'success', '2026-01-02T00:00:00Z'),
        ]

        expect(resolveRollbackTarget(deployments, 'b')).toBeNull()
        expect(resolveRollbackTarget(deployments, 'missing')).toBeNull()
        expect(resolveRollbackTarget(deployments, null)).toBeNull()
    })

    it('tolerates an unparseable timestamp without selecting it', () => {
        const deployments = [
            row('a', 'svc', 'production', 'success', 'not-a-date'),
            row('b', 'svc', 'production', 'success', '2026-01-02T00:00:00Z'),
        ]

        expect(resolveRollbackTarget(deployments, 'b')).toBeNull()
    })
})
