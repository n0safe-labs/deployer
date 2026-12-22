import { Effect, Result } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import {
    ProjectAccessDenied,
    ProjectAccessService,
} from '@deployer/shared/core/modules/project/services/project-access.service'
import type {
    ReleaseGateCandidateTarget,
    ReleaseGateHttpMethod,
    TrafficShadowDescriptor,
    TrafficShadowPolicy,
    TrafficShadowState,
} from '@deployer/runtime-contracts/modules/deployment/release-gate'

import { TrafficShadowObservationSource } from './traffic-shadow.observation-source'
import { TrafficShadowRepository } from './traffic-shadow.repository'
import { TrafficShadowService } from './traffic-shadow.service'
import { TrafficShadowTargetResolver } from './traffic-shadow.target-resolver'

function either<A, E, R>(effect: Effect.Effect<A, E, R>) {
    return Effect.map(effect.pipe(Effect.result), (result) =>
        Result.isFailure(result)
            ? { _tag: 'Left' as const, left: result.failure }
            : { _tag: 'Right' as const, right: result.success }
    )
}

const SERVICE_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'

const scope = {
    organizationId: 'org-1',
    projectId: PROJECT_ID,
    serviceId: SERVICE_ID,
    servicePort: 8080,
}

function makeFakeRepository() {
    const policies = new Map<string, TrafficShadowPolicy>()
    const states = new Map<string, TrafficShadowState>()
    const keyOf = (org: string, serviceId: string, environment: string) =>
        `${org}|${serviceId}|${environment}`
    const upsertPolicy = vi.fn(
        (input: {
            id: string
            organizationId: string
            projectId: string
            serviceId: string
            environment: string
            enabled: boolean
            candidate: ReleaseGateCandidateTarget
            samplePercent: number
            headerMatches: Record<string, string> | null
            methods: ReleaseGateHttpMethod[] | null
            pathPrefix: string | null
            updatedBy: string | null
        }) => {
            const key = keyOf(
                input.organizationId,
                input.serviceId,
                input.environment
            )
            const existing = policies.get(key)
            const now = new Date().toISOString()
            const policy: TrafficShadowPolicy = {
                id: existing?.id ?? input.id,
                organizationId: input.organizationId,
                projectId: input.projectId,
                serviceId: input.serviceId,
                environment: input.environment,
                enabled: input.enabled,
                candidate: input.candidate,
                samplePercent: input.samplePercent,
                headerMatches: input.headerMatches,
                methods: input.methods,
                pathPrefix: input.pathPrefix,
                updatedBy: input.updatedBy,
                createdAt: existing?.createdAt ?? now,
                updatedAt: now,
            }
            policies.set(key, policy)
            return Effect.succeed(policy)
        }
    )
    const upsertState = vi.fn(
        (input: {
            id: string
            organizationId: string
            projectId: string
            serviceId: string
            environment: string
            policyId: string
            enabled: boolean
            status: TrafficShadowState['status']
            descriptor: TrafficShadowDescriptor | null
            refusalCode: string | null
            refusalReason: string | null
            dependency: string | null
            manualPath: string | null
            mirroredRequests: number | null
            totalRequests: number | null
            windowStartedAt: Date | null
            windowEndedAt: Date | null
            observedAt: Date | null
        }) => {
            const key = keyOf(
                input.organizationId,
                input.serviceId,
                input.environment
            )
            const existing = states.get(key)
            const now = new Date().toISOString()
            const state: TrafficShadowState = {
                id: existing?.id ?? input.id,
                organizationId: input.organizationId,
                projectId: input.projectId,
                serviceId: input.serviceId,
                environment: input.environment,
                policyId: input.policyId,
                enabled: input.enabled,
                status: input.status,
                descriptor: input.descriptor,
                refusalCode: input.refusalCode,
                refusalReason: input.refusalReason,
                dependency: input.dependency,
                manualPath: input.manualPath,
                mirroredRequests: input.mirroredRequests,
                totalRequests: input.totalRequests,
                windowStartedAt: input.windowStartedAt?.toISOString() ?? null,
                windowEndedAt: input.windowEndedAt?.toISOString() ?? null,
                observedAt: input.observedAt?.toISOString() ?? null,
                createdAt: existing?.createdAt ?? now,
                updatedAt: now,
            }
            states.set(key, state)
            return Effect.succeed(state)
        }
    )
    const repository = {
        findServiceScope: vi.fn(() => Effect.succeed(scope)),
        findPolicy: vi.fn((org: string, serviceId: string, env: string) =>
            Effect.succeed(policies.get(keyOf(org, serviceId, env)) ?? null)
        ),
        upsertPolicy,
        findState: vi.fn((org: string, serviceId: string, env: string) =>
            Effect.succeed(states.get(keyOf(org, serviceId, env)) ?? null)
        ),
        upsertState,
    }
    return { repository, policies, states, upsertPolicy, upsertState }
}

function makeHarness(options?: {
    readonly resolver?: ReturnType<typeof vi.fn>
    readonly observation?: ReturnType<typeof vi.fn>
    readonly access?: ReturnType<typeof vi.fn>
}) {
    const fake = makeFakeRepository()
    const resolve =
        options?.resolver ??
        vi.fn(({ candidate }: { candidate: ReleaseGateCandidateTarget }) =>
            Effect.succeed({
                available: true as const,
                backendUrl: `http://${candidate.containerName ?? candidate.host ?? 'candidate'}:${String(candidate.port ?? 80)}`,
                targetKind: 'container' as const,
                targetName: candidate.containerName ?? 'candidate',
            })
        )
    const observe =
        options?.observation ??
        vi.fn(() =>
            Effect.succeed({
                available: true as const,
                mirroredRequests: 4,
                totalRequests: 40,
            })
        )
    const assertProjectAccess =
        options?.access ??
        vi.fn(() => Effect.succeed({ id: PROJECT_ID, ownerId: 'user-1' }))
    const service = new TrafficShadowService.live()
    const provide = <A, E, R>(
        effect: Effect.Effect<A, E, R>
    ): Effect.Effect<A, E, never> =>
        effect.pipe(
            Effect.provideService(
                TrafficShadowRepository,
                fake.repository as never
            ),
            Effect.provideService(TrafficShadowTargetResolver, {
                resolve,
            } as never),
            Effect.provideService(TrafficShadowObservationSource, {
                observe,
            } as never),
            Effect.provideService(ProjectAccessService, {
                assertProjectAccess,
            } as never),
            Effect.provideService(ProjectAccessRepository, {} as never)
        ) as Effect.Effect<A, E, never>
    const upsert = (input: Parameters<typeof service.upsertPolicy>[0]) =>
        Effect.runPromise(provide(service.upsertPolicy(input)))
    const getPolicy = (input: Parameters<typeof service.getPolicy>[0]) =>
        Effect.runPromise(provide(service.getPolicy(input)))
    const getState = (input: Parameters<typeof service.getState>[0]) =>
        Effect.runPromise(provide(service.getState(input)))
    const getDescriptor = (
        input: Parameters<typeof service.getDescriptor>[0]
    ) => Effect.runPromise(provide(service.getDescriptor(input)))
    const recordObservation = (
        input: Parameters<typeof service.recordObservation>[0]
    ) => Effect.runPromise(provide(service.recordObservation(input)))
    return {
        ...fake,
        service,
        provide,
        resolve,
        observe,
        assertProjectAccess,
        upsert,
        getPolicy,
        getState,
        getDescriptor,
        recordObservation,
    }
}

const candidate = {
    containerName: 'candidate-canary',
    network: 'private',
    port: 8080,
}

const baseUpsert = {
    serviceId: SERVICE_ID,
    environment: 'production',
    enabled: true,
    candidate,
    samplePercent: 25,
    headerMatches: { 'x-canary': 'true' },
    methods: ['GET'] as ReleaseGateHttpMethod[],
    pathPrefix: '/api',
    requesterId: 'user-1',
}

describe('TrafficShadowService', () => {
    it('persists an enabled policy, validates the target and returns the mirroring descriptor', async () => {
        const harness = makeHarness()
        const result = await harness.upsert({
            ...baseUpsert,
            methods: ['GET'],
        })
        expect(result.policy).toMatchObject({
            serviceId: SERVICE_ID,
            environment: 'production',
            enabled: true,
            samplePercent: 25,
            headerMatches: { 'x-canary': 'true' },
            methods: ['GET'],
            pathPrefix: '/api',
            updatedBy: 'user-1',
        })
        expect(result.state).toMatchObject({
            status: 'configured',
            enabled: true,
            refusalCode: null,
            descriptor: {
                kind: 'traefik_mirroring',
                primaryServiceName:
                    'deploy-22222222-2222-4222-8222-222222222222-production-svc',
                config: {
                    mirroring: {
                        service:
                            'deploy-22222222-2222-4222-8222-222222222222-production-svc',
                        mirrors: [
                            {
                                name: 'deploy-22222222-2222-4222-8222-222222222222-production-svc-mirror',
                                percent: 25,
                            },
                        ],
                    },
                },
                mirrorBackend: {
                    url: 'http://candidate-canary:8080',
                },
                match: {
                    headers: { 'x-canary': 'true' },
                    methods: ['GET'],
                    pathPrefix: '/api',
                },
            },
        })
        expect(harness.resolve).toHaveBeenCalledWith({
            candidate,
        })
        expect(harness.assertProjectAccess).toHaveBeenCalledWith(
            PROJECT_ID,
            'user-1',
            ['owner', 'maintainer', 'deployer']
        )

        const descriptor = await harness.getDescriptor({
            serviceId: SERVICE_ID,
            environment: 'production',
            primaryServiceName: 'custom-route-svc',
            requesterId: 'user-1',
        })
        expect(descriptor).toMatchObject({
            serviceId: SERVICE_ID,
            environment: 'production',
            enabled: true,
            descriptor: {
                serviceName: 'custom-route-svc-shadow',
                config: {
                    mirroring: {
                        service: 'custom-route-svc',
                        mirrors: [
                            { name: 'custom-route-svc-mirror', percent: 25 },
                        ],
                    },
                },
                mirrorBackend: {
                    name: 'custom-route-svc-mirror',
                    url: 'http://candidate-canary:8080',
                },
            },
        })
        const policy = await harness.getPolicy({
            serviceId: SERVICE_ID,
            environment: 'production',
            requesterId: 'user-1',
        })
        expect(policy?.id).toBe(result.policy.id)
    })

    it('disables shadowing and returns a disabled state without resolving a target', async () => {
        const harness = makeHarness()
        const result = await harness.upsert({
            ...baseUpsert,
            enabled: false,
        })
        expect(result.policy.enabled).toBe(false)
        expect(result.state).toMatchObject({
            enabled: false,
            status: 'disabled',
            descriptor: null,
        })
        expect(harness.resolve).not.toHaveBeenCalled()
        const descriptor = await harness.getDescriptor({
            serviceId: SERVICE_ID,
            environment: 'production',
        })
        expect(descriptor).toMatchObject({
            enabled: false,
            descriptor: null,
            state: { status: 'disabled' },
        })
    })

    it('refuses an unavailable shadow target before persisting the policy', async () => {
        const harness = makeHarness({
            resolver: vi.fn(() =>
                Effect.succeed({
                    available: false as const,
                    code: 'shadow_target_unavailable' as const,
                    reason: 'candidate container is gone',
                    dependency: "docker container 'candidate-canary'",
                    manualPath: 'start the candidate',
                })
            ),
        })
        const outcome = await Effect.runPromise(
            either(harness.provide(harness.service.upsertPolicy(baseUpsert)))
        )
        expect(outcome._tag).toBe('Left')
        if (outcome._tag === 'Left') {
            expect(outcome.left).toMatchObject({
                _tag: 'TrafficShadowRefused',
                code: 'shadow_target_unavailable',
                dependency: "docker container 'candidate-canary'",
                manualPath: 'start the candidate',
            })
        }
        expect(harness.upsertPolicy).not.toHaveBeenCalled()
        expect(harness.upsertState).not.toHaveBeenCalled()
    })

    it('persists refused state when the target disappears on descriptor read', async () => {
        const resolver = vi
            .fn()
            .mockReturnValueOnce(
                Effect.succeed({
                    available: true as const,
                    backendUrl: 'http://candidate-canary:8080',
                    targetKind: 'container' as const,
                    targetName: 'candidate-canary',
                })
            )
            .mockReturnValue(
                Effect.succeed({
                    available: false as const,
                    code: 'shadow_target_unavailable' as const,
                    reason: 'candidate container is gone',
                    dependency: "docker container 'candidate-canary'",
                    manualPath: 'start the candidate',
                })
            )
        const harness = makeHarness({ resolver })
        await harness.upsert(baseUpsert)
        const outcome = await Effect.runPromise(
            either(
                harness.provide(
                    harness.service.getDescriptor({
                        serviceId: SERVICE_ID,
                        environment: 'production',
                    })
                )
            )
        )
        expect(outcome._tag).toBe('Left')
        if (outcome._tag === 'Left') {
            expect(outcome.left).toMatchObject({
                _tag: 'TrafficShadowRefused',
                code: 'shadow_target_unavailable',
            })
        }
        const state = await harness.getState({
            serviceId: SERVICE_ID,
            environment: 'production',
        })
        expect(state).toMatchObject({
            status: 'refused',
            descriptor: null,
            refusalCode: 'shadow_target_unavailable',
            dependency: "docker container 'candidate-canary'",
            mirroredRequests: null,
            totalRequests: null,
        })
    })

    it('records observed mirrored requests and window timestamps', async () => {
        const harness = makeHarness()
        await harness.upsert(baseUpsert)
        const state = await harness.recordObservation({
            serviceId: SERVICE_ID,
            environment: 'production',
            windowSeconds: 300,
            requesterId: 'user-1',
        })
        expect(state).toMatchObject({
            status: 'observed',
            mirroredRequests: 4,
            totalRequests: 40,
            refusalCode: null,
            observedAt: expect.any(String),
            windowStartedAt: expect.any(String),
            windowEndedAt: expect.any(String),
        })
        expect(harness.observe).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: SERVICE_ID,
                environment: 'production',
            })
        )
        const persisted = await harness.getState({
            serviceId: SERVICE_ID,
            environment: 'production',
        })
        expect(persisted).toMatchObject({
            status: 'observed',
            mirroredRequests: 4,
            totalRequests: 40,
        })
    })

    it('persists unknown with null counts when no observation source answers', async () => {
        const harness = makeHarness({
            observation: vi.fn(() =>
                Effect.succeed({
                    available: false as const,
                    reason: 'no traefik metrics source',
                    dependency: 'traefik mirroring metrics/access logs',
                    manualPath: 'wire a source',
                })
            ),
        })
        await harness.upsert(baseUpsert)
        const outcome = await Effect.runPromise(
            either(
                harness.provide(
                    harness.service.recordObservation({
                        serviceId: SERVICE_ID,
                        environment: 'production',
                        windowSeconds: 300,
                    })
                )
            )
        )
        expect(outcome._tag).toBe('Left')
        if (outcome._tag === 'Left') {
            expect(outcome.left).toMatchObject({
                _tag: 'TrafficShadowRefused',
                code: 'observation_source_unavailable',
                dependency: 'traefik mirroring metrics/access logs',
                manualPath: 'wire a source',
            })
        }
        const state = await harness.getState({
            serviceId: SERVICE_ID,
            environment: 'production',
        })
        expect(state).toMatchObject({
            status: 'unknown',
            refusalCode: 'observation_source_unavailable',
            mirroredRequests: null,
            totalRequests: null,
            observedAt: null,
        })
    })

    it('refuses invalid observation counts and keeps counts null', async () => {
        const harness = makeHarness({
            observation: vi.fn(() =>
                Effect.succeed({
                    available: true as const,
                    mirroredRequests: 10,
                    totalRequests: 5,
                })
            ),
        })
        await harness.upsert(baseUpsert)
        const outcome = await Effect.runPromise(
            either(
                harness.provide(
                    harness.service.recordObservation({
                        serviceId: SERVICE_ID,
                        environment: 'production',
                        windowSeconds: 300,
                    })
                )
            )
        )
        expect(outcome._tag).toBe('Left')
        if (outcome._tag === 'Left') {
            expect(outcome.left).toMatchObject({
                _tag: 'TrafficShadowRefused',
                code: 'observation_invalid',
            })
        }
        const state = await harness.getState({
            serviceId: SERVICE_ID,
            environment: 'production',
        })
        expect(state).toMatchObject({
            status: 'unknown',
            mirroredRequests: null,
            totalRequests: null,
        })
    })

    it('refuses observations while shadowing is disabled', async () => {
        const harness = makeHarness()
        await harness.upsert({ ...baseUpsert, enabled: false })
        const outcome = await Effect.runPromise(
            either(
                harness.provide(
                    harness.service.recordObservation({
                        serviceId: SERVICE_ID,
                        environment: 'production',
                        windowSeconds: 300,
                    })
                )
            )
        )
        expect(outcome._tag).toBe('Left')
        if (outcome._tag === 'Left') {
            expect(outcome.left).toMatchObject({
                _tag: 'TrafficShadowRefused',
                code: 'shadow_disabled',
            })
        }
        expect(harness.observe).not.toHaveBeenCalled()
    })

    it('refuses cross-tenant callers before resolving or persisting', async () => {
        const access = vi.fn(() =>
            Effect.fail(
                new ProjectAccessDenied({
                    message:
                        'You do not have permission to perform this action',
                    projectId: PROJECT_ID,
                })
            )
        )
        const harness = makeHarness({ access })
        const outcome = await Effect.runPromise(
            either(
                harness.provide(
                    harness.service.upsertPolicy({
                        ...baseUpsert,
                        requesterId: 'stranger',
                    })
                )
            )
        )
        expect(outcome._tag).toBe('Left')
        if (outcome._tag === 'Left') {
            expect(outcome.left).toMatchObject({ _tag: 'RuntimeForbidden' })
        }
        expect(harness.resolve).not.toHaveBeenCalled()
        expect(harness.upsertPolicy).not.toHaveBeenCalled()
    })
})
