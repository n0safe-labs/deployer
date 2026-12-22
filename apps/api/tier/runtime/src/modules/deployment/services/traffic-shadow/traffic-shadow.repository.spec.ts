import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { TrafficShadowRepository } from './traffic-shadow.repository'

const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'
const POLICY_ID = '44444444-4444-4444-8444-444444444444'
const STATE_ID = '55555555-5555-4555-8555-555555555555'

function makeFakeDb(result: unknown) {
    const calls = {
        select: [] as unknown[],
        from: [] as unknown[],
        where: [] as unknown[],
        limit: [] as unknown[],
        insert: [] as unknown[],
        values: [] as unknown[],
        onConflictDoUpdate: [] as unknown[],
        returning: [] as unknown[],
    }
    const chain: Record<string, unknown> = {}
    const recorder = (name: keyof typeof calls, terminal: boolean) =>
        vi.fn((...args: unknown[]) => {
            calls[name].push(...args)
            return terminal ? Promise.resolve(result) : chain
        })
    for (const name of [
        'select',
        'from',
        'where',
        'limit',
        'insert',
        'values',
        'onConflictDoUpdate',
        'returning',
    ] as const) {
        chain[name] = recorder(name, name === 'limit' || name === 'returning')
    }
    return {
        db: {
            select: recorder('select', false),
            insert: recorder('insert', false),
        },
        calls,
    }
}

function policyRow(overrides: Record<string, unknown> = {}) {
    const now = new Date('2026-02-03T04:05:06.000Z')
    return {
        id: POLICY_ID,
        organizationId: 'org-1',
        projectId: PROJECT_ID,
        serviceId: SERVICE_ID,
        environment: 'production',
        enabled: true,
        candidate: { containerName: 'candidate', port: 8080 },
        samplePercent: 25,
        headerMatches: { 'x-canary': 'true' },
        methods: ['GET'],
        pathPrefix: '/api',
        updatedBy: 'user-1',
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

function stateRow(overrides: Record<string, unknown> = {}) {
    const now = new Date('2026-02-03T04:05:06.000Z')
    return {
        id: STATE_ID,
        organizationId: 'org-1',
        projectId: PROJECT_ID,
        serviceId: SERVICE_ID,
        environment: 'production',
        policyId: POLICY_ID,
        enabled: true,
        status: 'configured',
        descriptor: {
            kind: 'traefik_mirroring',
            serviceName: 'primary-shadow',
            primaryServiceName: 'primary',
            mirrorServiceName: 'primary-mirror',
            config: {
                mirroring: {
                    service: 'primary',
                    mirrors: [{ name: 'primary-mirror', percent: 25 }],
                },
            },
            mirrorBackend: {
                name: 'primary-mirror',
                url: 'http://candidate:8080',
            },
            match: null,
        },
        refusalCode: null,
        refusalReason: null,
        dependency: null,
        manualPath: null,
        mirroredRequests: 4,
        totalRequests: 40,
        windowStartedAt: now,
        windowEndedAt: now,
        observedAt: now,
        createdAt: now,
        updatedAt: now,
        ...overrides,
    }
}

describe('TrafficShadowRepository', () => {
    it('resolves service scope from services', async () => {
        const { db, calls } = makeFakeDb([
            {
                organizationId: 'org-1',
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                servicePort: 8080,
            },
        ])
        const repository = new TrafficShadowRepository.live({ db } as never)
        const scope = await Effect.runPromise(
            repository.findServiceScope(SERVICE_ID)
        )
        expect(scope).toEqual({
            organizationId: 'org-1',
            projectId: PROJECT_ID,
            serviceId: SERVICE_ID,
            servicePort: 8080,
        })
        expect(calls.from).toHaveLength(1)
    })

    it('upserts and maps policy rows', async () => {
        const { db, calls } = makeFakeDb([policyRow()])
        const repository = new TrafficShadowRepository.live({ db } as never)
        const policy = await Effect.runPromise(
            repository.upsertPolicy({
                id: POLICY_ID,
                organizationId: 'org-1',
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                environment: 'production',
                enabled: true,
                candidate: { containerName: 'candidate', port: 8080 },
                samplePercent: 25,
                headerMatches: { 'x-canary': 'true' },
                methods: ['GET'],
                pathPrefix: '/api',
                updatedBy: 'user-1',
            })
        )
        expect(calls.values[0]).toMatchObject({
            organizationId: 'org-1',
            projectId: PROJECT_ID,
            serviceId: SERVICE_ID,
            environment: 'production',
            enabled: true,
            samplePercent: 25,
            headerMatches: { 'x-canary': 'true' },
            methods: ['GET'],
            pathPrefix: '/api',
        })
        expect(calls.onConflictDoUpdate[0]).toMatchObject({
            set: expect.objectContaining({
                enabled: true,
                samplePercent: 25,
                updatedBy: 'user-1',
            }),
        })
        expect(policy).toMatchObject({
            id: POLICY_ID,
            serviceId: SERVICE_ID,
            samplePercent: 25,
            headerMatches: { 'x-canary': 'true' },
            methods: ['GET'],
            createdAt: '2026-02-03T04:05:06.000Z',
        })
    })

    it('upserts and maps state rows including nullable counts', async () => {
        const { db, calls } = makeFakeDb([
            stateRow({
                status: 'unknown',
                descriptor: null,
                refusalCode: 'observation_source_unavailable',
                refusalReason: 'no source',
                dependency: 'traefik metrics',
                manualPath: 'wire source',
                mirroredRequests: null,
                totalRequests: null,
                observedAt: null,
            }),
        ])
        const repository = new TrafficShadowRepository.live({ db } as never)
        const state = await Effect.runPromise(
            repository.upsertState({
                id: STATE_ID,
                organizationId: 'org-1',
                projectId: PROJECT_ID,
                serviceId: SERVICE_ID,
                environment: 'production',
                policyId: POLICY_ID,
                enabled: true,
                status: 'unknown',
                descriptor: null,
                refusalCode: 'observation_source_unavailable',
                refusalReason: 'no source',
                dependency: 'traefik metrics',
                manualPath: 'wire source',
                mirroredRequests: null,
                totalRequests: null,
                windowStartedAt: null,
                windowEndedAt: null,
                observedAt: null,
            })
        )
        expect(calls.values[0]).toMatchObject({
            status: 'unknown',
            mirroredRequests: null,
            totalRequests: null,
            refusalCode: 'observation_source_unavailable',
        })
        expect(state).toMatchObject({
            status: 'unknown',
            descriptor: null,
            mirroredRequests: null,
            totalRequests: null,
            refusalReason: 'no source',
        })
    })

    it('reads policy/state scoped and maps failures to TrafficShadowStorageFailed', async () => {
        const { db, calls } = makeFakeDb([policyRow()])
        const repository = new TrafficShadowRepository.live({ db } as never)
        const policy = await Effect.runPromise(
            repository.findPolicy('org-1', SERVICE_ID, 'production')
        )
        expect(policy?.id).toBe(POLICY_ID)
        expect(calls.where).toHaveLength(1)

        const failing = makeFakeDb([])
        vi.mocked(failing.db.select).mockImplementationOnce(
            () =>
                ({
                    from: () => ({
                        where: () => ({
                            limit: () => Promise.reject(new Error('db down')),
                        }),
                    }),
                }) as never
        )
        const failingRepository = new TrafficShadowRepository.live({
            db: failing.db,
        } as never)
        const outcome = await Effect.runPromise(
            Effect.result(
                failingRepository.findState('org-1', SERVICE_ID, 'production')
            )
        )
        expect(outcome).toMatchObject({
            _tag: 'Failure',
            failure: { _tag: 'TrafficShadowStorageFailed' },
        })
    })
})
