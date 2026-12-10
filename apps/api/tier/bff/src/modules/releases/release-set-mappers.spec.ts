import { describe, expect, it } from 'vitest'

import {
    requestedServiceIds,
    toReleaseSet,
    toReleaseSetProgress,
    toReleaseSetRollback,
    toReleaseSetSummary,
    type RuntimeReleaseSet,
    type RuntimeReleaseSetMember,
} from './release-set-mappers'

const SERVICE_A = '11111111-1111-4111-8111-111111111111'
const SERVICE_B = '22222222-2222-4222-8222-222222222222'
const SERVICE_C = '33333333-3333-4333-8333-333333333333'
const DEPLOYMENT_A = '44444444-4444-4444-8444-444444444444'
const DEPLOYMENT_B = '55555555-5555-4555-8555-555555555555'

const member = (
    overrides: Partial<RuntimeReleaseSetMember> = {}
): RuntimeReleaseSetMember => ({
    serviceId: SERVICE_A,
    serviceName: 'api',
    deploymentId: DEPLOYMENT_A,
    status: 'success',
    requested: true,
    error: null,
    ...overrides,
})

const set = (
    overrides: Partial<RuntimeReleaseSet> = {}
): RuntimeReleaseSet => ({
    releaseSetId: '66666666-6666-4666-8666-666666666666',
    projectId: '77777777-7777-4777-8777-777777777777',
    environment: 'production',
    status: 'succeeded',
    waves: [{ index: 0, members: [member()] }],
    services: [member()],
    createdAt: '2026-12-01T10:00:00.000Z',
    finishedAt: '2026-12-01T10:05:00.000Z',
    ...overrides,
})

describe('toReleaseSetProgress', () => {
    it('partitions every member into pending, running, succeeded and failed', () => {
        const progress = toReleaseSetProgress([
            member({ status: 'pending' }),
            member({ status: 'awaiting_approval' }),
            member({ status: 'queued' }),
            member({ status: 'building' }),
            member({ status: 'deploying' }),
            member({ status: 'success' }),
            member({ status: 'failed' }),
            member({ status: 'cancelled' }),
        ])

        expect(progress).toEqual({
            total: 8,
            pending: 3,
            running: 2,
            succeeded: 1,
            failed: 2,
        })
    })

    it('counts an empty set as zero everywhere', () => {
        expect(toReleaseSetProgress([])).toEqual({
            total: 0,
            pending: 0,
            running: 0,
            succeeded: 0,
            failed: 0,
        })
    })
})

describe('requestedServiceIds', () => {
    it('keeps only the requested services, once, in listing order', () => {
        expect(
            requestedServiceIds([
                member({ serviceId: SERVICE_A, requested: true }),
                member({ serviceId: SERVICE_B, requested: false }),
                member({ serviceId: SERVICE_A, requested: true }),
                member({ serviceId: SERVICE_C, requested: true }),
            ])
        ).toEqual([SERVICE_A, SERVICE_C])
    })
})

describe('toReleaseSet', () => {
    it('maps the set id, orders the waves and counts the progress', () => {
        const mapped = toReleaseSet(
            set({
                waves: [
                    { index: 1, members: [member({ status: 'queued' })] },
                    {
                        index: 0,
                        members: [
                            member({ serviceId: SERVICE_A, status: 'success' }),
                            member({
                                serviceId: SERVICE_B,
                                status: 'failed',
                                error: 'build failed',
                            }),
                        ],
                    },
                ],
            })
        )

        expect(mapped.id).toBe('66666666-6666-4666-8666-666666666666')
        expect(mapped.waves.map((wave) => wave.index)).toEqual([0, 1])
        expect(mapped.progress).toEqual({
            total: 3,
            pending: 1,
            running: 0,
            succeeded: 1,
            failed: 1,
        })
        expect(mapped.waves[0]?.members[1]?.error).toBe('build failed')
        expect(mapped.requestedServiceIds).toEqual([SERVICE_A, SERVICE_B])
        expect(mapped.notChecked).toEqual([])
    })

    it('keeps nulls null: an unreadable name, an uncreated release and a set that has not finished', () => {
        const mapped = toReleaseSet(
            set({
                status: 'running',
                finishedAt: null,
                waves: [
                    {
                        index: 0,
                        members: [
                            member({
                                serviceName: null,
                                deploymentId: null,
                                status: 'queued',
                                error: null,
                            }),
                        ],
                    },
                ],
            })
        )

        expect(mapped.status).toBe('running')
        expect(mapped.finishedAt).toBeNull()
        expect(mapped.waves[0]?.members[0]).toEqual({
            serviceId: SERVICE_A,
            serviceName: null,
            deploymentId: null,
            status: 'queued',
            error: null,
        })
    })

    it('normalizes a timestamp the runtime sent without milliseconds', () => {
        const mapped = toReleaseSet(
            set({
                createdAt: '2026-12-01T10:00:00Z',
                finishedAt: '2026-12-01T10:05:00Z',
            })
        )

        expect(mapped.createdAt).toBe('2026-12-01T10:00:00.000Z')
        expect(mapped.finishedAt).toBe('2026-12-01T10:05:00.000Z')
    })

    it('names the sources it could not read instead of leaving them empty', () => {
        const mapped = toReleaseSet(set(), ['services', 'projects'])
        expect(mapped.notChecked).toEqual(['services', 'projects'])
    })

    it('carries a partial verdict unchanged', () => {
        const mapped = toReleaseSet(set({ status: 'partial' }))
        expect(mapped.status).toBe('partial')
    })
})

describe('toReleaseSetSummary', () => {
    it('maps the set id and keeps the set-level facts', () => {
        const summary = toReleaseSetSummary({
            releaseSetId: '66666666-6666-4666-8666-666666666666',
            projectId: '77777777-7777-4777-8777-777777777777',
            environment: 'production',
            status: 'partial',
            serviceCount: 3,
            createdAt: '2026-12-01T10:00:00Z',
            finishedAt: null,
        })

        expect(summary).toEqual({
            id: '66666666-6666-4666-8666-666666666666',
            projectId: '77777777-7777-4777-8777-777777777777',
            environment: 'production',
            status: 'partial',
            serviceCount: 3,
            createdAt: '2026-12-01T10:00:00.000Z',
            finishedAt: null,
        })
    })
})

describe('toReleaseSetRollback', () => {
    const restored = {
        serviceId: SERVICE_A,
        deploymentId: DEPLOYMENT_A,
        targetId: DEPLOYMENT_B,
        releaseId: '88888888-8888-4888-8888-888888888888',
        status: 'succeeded' as const,
    }
    const refused = {
        serviceId: SERVICE_B,
        deploymentId: DEPLOYMENT_B,
        reason: 'release failed; only a successful release can be rolled back',
    }

    it('succeeds only when every service was restored', () => {
        const result = toReleaseSetRollback('set-1', {
            rolledBack: [restored],
            failed: [],
        })
        expect(result.status).toBe('succeeded')
        expect(result.rolledBack).toEqual([restored])
        expect(result.failed).toEqual([])
        expect(result.message).toBe('Rolled back all 1 service.')
    })

    it('is partial when some services were restored and some were refused', () => {
        const result = toReleaseSetRollback('set-1', {
            rolledBack: [restored],
            failed: [refused],
        })
        expect(result.status).toBe('partial')
        expect(result.rolledBack).toHaveLength(1)
        expect(result.failed).toHaveLength(1)
        expect(result.message).toBe(
            'Rolled back 1 of 2 services; 1 could not be restored.'
        )
    })

    it('fails when no service could be restored', () => {
        const result = toReleaseSetRollback('set-1', {
            rolledBack: [],
            failed: [refused, { ...refused, serviceId: SERVICE_C }],
        })
        expect(result.status).toBe('failed')
        expect(result.message).toBe(
            'No service could be rolled back (2 refused).'
        )
    })

    it('fails an empty set without inventing a service', () => {
        const result = toReleaseSetRollback('set-1', {
            rolledBack: [],
            failed: [],
        })
        expect(result.status).toBe('failed')
        expect(result.message).toBe(
            'The release set had no successful releases to roll back.'
        )
    })
})
