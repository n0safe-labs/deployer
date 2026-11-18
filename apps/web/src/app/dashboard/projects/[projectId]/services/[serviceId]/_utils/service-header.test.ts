import { describe, expect, it } from 'vitest'

import {
    cancellableDeployment,
    commitLabel,
    deployingChip,
    enabledServiceEnvironments,
    failedButServing,
    filterByEnvironment,
    isRunningDeployment,
    latestSuccessful,
    newestDeployment,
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
        triggeredBy: string | null
    }> = {}
) => ({
    id,
    status: overrides.status ?? 'success',
    environment: overrides.environment ?? 'production',
    createdAt: overrides.createdAt ?? `2026-11-0${id}T10:00:00.000Z`,
    triggeredBy:
        overrides.triggeredBy === undefined ? 'user-1' : overrides.triggeredBy,
    sourceConfig: overrides.commitSha
        ? { commitSha: overrides.commitSha }
        : null,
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
                    {
                        serviceId: 's1',
                        environmentName: 'production',
                        isEnabled: true,
                    },
                    {
                        serviceId: 's1',
                        environmentName: 'staging',
                        isEnabled: true,
                    },
                    {
                        serviceId: 's1',
                        environmentName: 'staging',
                        isEnabled: true,
                    },
                    {
                        serviceId: 's1',
                        environmentName: 'preview',
                        isEnabled: false,
                    },
                    {
                        serviceId: 's2',
                        environmentName: 'production',
                        isEnabled: true,
                    },
                ],
                's1'
            )
        ).toEqual(['production', 'staging'])
    })

    it('describes a run in flight, with commit, environment and initiator', () => {
        expect(
            deployingChip(
                row('1', {
                    status: 'deploying',
                    environment: 'staging',
                    commitSha: 'abcdef123456',
                })
            )
        ).toBe('Deploying abcdef1 (staging, by user-1)')
        expect(
            deployingChip(row('1', { status: 'building', triggeredBy: null }))
        ).toBe('Deploying 1 (production, by system)')
        expect(deployingChip(row('1', { status: 'success' }))).toBeNull()
        expect(deployingChip(null)).toBeNull()
    })

    it('reports the older success still serving when the newest run failed', () => {
        const rows = [
            row('1', {
                createdAt: '2026-11-01T10:00:00Z',
                commitSha: 'aaa1111',
            }),
            row('2', {
                status: 'failed',
                createdAt: '2026-11-02T10:00:00Z',
            }),
        ]
        expect(failedButServing(rows)).toMatchObject({
            failed: { id: '2' },
            serving: { id: '1' },
        })
        // A failed first deploy has nothing serving behind it.
        expect(failedButServing([rows[1]!])).toBeNull()
        // A successful newest run is not a failure banner.
        expect(
            failedButServing([row('1'), row('2', { status: 'success' })])
        ).toBeNull()
    })
})
