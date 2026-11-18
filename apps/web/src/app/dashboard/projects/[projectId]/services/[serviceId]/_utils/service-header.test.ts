import { describe, expect, it } from 'vitest'

import {
    cancellableDeployment,
    commitLabel,
    deploymentStatusOf,
    enabledServiceEnvironments,
    filterByEnvironment,
    isRunningDeployment,
    latestSuccessful,
    newestDeployment,
    replicaState,
    rollbackFrom,
    rollbackPair,
    summarizeReplicas,
} from './service-header'

const row = (
    id: string,
    overrides: Partial<{
        status: string
        environment: string
        createdAt: string
        commitSha: string
    }> = {}
) => ({
    id,
    status: overrides.status ?? 'success',
    environment: overrides.environment ?? 'production',
    createdAt: overrides.createdAt ?? `2026-11-0${id}T10:00:00.000Z`,
    sourceConfig: overrides.commitSha ? { commitSha: overrides.commitSha } : null,
})

describe('service header evidence', () => {
    it('picks the newest deployment and can cancel only a running one', () => {
        const rows = [
            row('1', { status: 'success', createdAt: '2026-11-01T10:00:00Z' }),
            row('2', { status: 'building', createdAt: '2026-11-02T10:00:00Z' }),
        ]
        expect(newestDeployment(rows)?.id).toBe('2')
        expect(cancellableDeployment(rows)?.id).toBe('2')
        expect(cancellableDeployment(rows.slice(0, 1))).toBeNull()
    })

    it('filters by environment and names the rollback pair', () => {
        const rows = [
            row('1', { createdAt: '2026-11-01T10:00:00Z' }),
            row('2', { status: 'failed', createdAt: '2026-11-02T10:00:00Z' }),
            row('3', { createdAt: '2026-11-03T10:00:00Z' }),
        ]
        expect(filterByEnvironment(rows, 'all')).toHaveLength(3)
        expect(filterByEnvironment(rows, 'staging')).toHaveLength(0)
        expect(latestSuccessful(rows)?.id).toBe('3')
        expect(rollbackPair(rows)).toMatchObject({
            current: { id: '3' },
            target: { id: '1' },
        })
        expect(rollbackPair(rows.slice(0, 1))).toBeNull()
        expect(isRunningDeployment(rows[1]!)).toBe(false)
        expect(rollbackFrom(rows, '3')).toMatchObject({
            current: { id: '3' },
            target: { id: '1' },
        })
        expect(rollbackFrom(rows, '1')).toMatchObject({
            current: { id: '3' },
            target: { id: '1' },
        })
        expect(rollbackFrom(rows, '2')).toBeNull()
    })

    it('shrinks the commit and counts replica health', () => {
        expect(commitLabel(row('1', { commitSha: 'abcdef123456' }))).toBe(
            'abcdef1'
        )
        expect(commitLabel(row('1'))).toBeNull()
        expect(
            summarizeReplicas([
                { health: 'healthy', status: 'running' },
                { health: 'unhealthy', status: 'running' },
                { health: 'starting', status: 'restarting' },
                { health: 'none', status: 'running' },
            ])
        ).toEqual({ total: 4, healthy: 1, unhealthy: 2 })
    })

    it('lists enabled environments for one service without duplicates', () => {
        expect(
            enabledServiceEnvironments(
                [
                    { serviceId: 's1', environmentName: 'production', isEnabled: true },
                    { serviceId: 's1', environmentName: 'staging', isEnabled: true },
                    { serviceId: 's1', environmentName: 'staging', isEnabled: true },
                    { serviceId: 's1', environmentName: 'preview', isEnabled: false },
                    { serviceId: 's2', environmentName: 'production', isEnabled: true },
                ],
                's1'
            )
        ).toEqual(['production', 'staging'])
    })

    it('reads the lamp from replicas, and never calls an unseen replica stopped', () => {
        expect(replicaState({ total: 0, healthy: 0, unhealthy: 0 })).toBeNull()
        expect(replicaState({ total: 3, healthy: 3, unhealthy: 0 })).toBe(
            'running'
        )
        expect(replicaState({ total: 3, healthy: 2, unhealthy: 1 })).toBe(
            'degraded'
        )
        expect(replicaState({ total: 2, healthy: 0, unhealthy: 0 })).toBe(
            'starting'
        )
    })

    it('accepts only contract run statuses for the header lamp', () => {
        expect(deploymentStatusOf('success')).toBe('success')
        expect(deploymentStatusOf('active')).toBeNull()
        expect(deploymentStatusOf(undefined)).toBeNull()
    })
})
