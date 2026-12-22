import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'

import { DeploymentRepositoryPort } from '../../ports/deployment.ports'
import { SERVICE_DRAFT_REASON } from '../../rules/service-draft.guard'
import { DeploymentService } from '../deployment/deployment.service'

import { DeploymentScalePreviewService } from './deployment-scale-preview.service'
import {
    evaluateCapacity,
    nodeCapacityTotals,
    reservedCapacityFromServices,
    resolveScaleToZeroDeclaration,
} from './deployment-scale.guardrails'


/**
 * Same test-only mock as deployment-scale.service.spec.ts: the real
 * DeploymentService module's relative imports are stale after the services/
 * move at this branch tip, so it cannot load here yet. The mock registers
 * the same Effect service identifier the production tag uses.
 */
vi.mock('../deployment/deployment.service', async () => {
    const { Context } = await import('effect')
    type MockDeploymentServiceShape = {
        readonly assertReadAccess: (...args: never[]) => Effect.Effect<void>
        readonly assertServiceWriteAccess: (
            ...args: never[]
        ) => Effect.Effect<void>
    }
    class DeploymentService extends Context.Service<
        DeploymentService,
        MockDeploymentServiceShape
    >()('runtime/DeploymentService') {}
    return { DeploymentService }
})

const latest = {
    id: 'dep-1',
    containerName: 'deployer-p-s',
    environment: 'production',
    metadata: { swarmIdentity: { serviceName: 'deployer-p-s' } },
}

function setup(overrides?: {
    latest?: unknown
    serviceState?: string | null
    replicas?: { min: number; desired: number; max: number }
    projectSettings?: Record<string, unknown> | null
    builderConfig?: Record<string, unknown> | null
    inspectSummary?: Record<string, unknown>
    inspectFails?: boolean
    nodes?: readonly Record<string, unknown>[]
    services?: readonly Record<string, unknown>[]
}) {
    const assertReadAccess = vi.fn(() => Effect.void)
    const assertServiceWriteAccess = vi.fn(() => Effect.void)
    const repository = {
        findLatestSuccessfulDeployment: vi.fn(() =>
            Promise.resolve(
                overrides?.latest === undefined ? latest : overrides.latest
            )
        ),
        getServiceDeployState: vi.fn(() =>
            Promise.resolve(
                overrides?.serviceState === undefined
                    ? 'active'
                    : overrides.serviceState
            )
        ),
        getRuntimeConfigurationSeed: vi.fn(() =>
            Promise.resolve({
                projectId: '22222222-2222-4222-8222-222222222222',
                projectSettings: overrides?.projectSettings ?? null,
                service: {
                    providerId: 'github',
                    builderConfig: overrides?.builderConfig ?? null,
                },
            })
        ),
    }
    const scale = vi.fn(() => Effect.void)
    const inspectSummary = overrides?.inspectSummary ?? {
        ID: 'svc-1',
        Spec: {
            Name: 'deployer-p-s',
            Mode: { Replicated: { Replicas: 2 } },
        },
    }
    const docker = {
        swarmServices: {
            scale,
            inspect: vi.fn(() =>
                overrides?.inspectFails === true
                    ? Effect.fail(new Error('engine down'))
                    : Effect.succeed(inspectSummary)
            ),
            listTasks: vi.fn(() => Effect.succeed([])),
            ...(overrides?.services === undefined
                ? {}
                : {
                      list: vi.fn(() =>
                          Effect.succeed(overrides.services ?? [])
                      ),
                  }),
        },
        ...(overrides?.nodes === undefined
            ? {}
            : {
                  swarmNodes: {
                      list: vi.fn(() => Effect.succeed(overrides.nodes ?? [])),
                  },
              }),
    }
    const bounds = overrides?.replicas ?? { min: 1, desired: 2, max: 10 }
    const accessor = {
        resolveForDeployment: vi.fn(() =>
            Effect.succeed({
                effective: { replicas: bounds },
            })
        ),
    }

    const run = (replicas = 3) =>
        Effect.runPromise(
            Effect.gen(function* () {
                const previewing = yield* DeploymentScalePreviewService
                return yield* previewing.preview({
                    serviceId: '11111111-1111-4111-8111-111111111111',
                    replicas,
                    requesterId: 'user-1',
                    requesterPlatformRole: null,
                })
            }).pipe(
                Effect.provideService(
                    DeploymentScalePreviewService,
                    new DeploymentScalePreviewService.live()
                ),
                Effect.provideService(DeploymentService, {
                    assertReadAccess,
                    assertServiceWriteAccess,
                } as never),
                Effect.provideService(
                    DeploymentRepositoryPort,
                    repository as never
                ),
                Effect.provideService(
                    RuntimeConfigurationAccessorService,
                    accessor as never
                ),
                Effect.provideService(DockerEngine, docker as never)
            )
        )

    return {
        run,
        scale,
        repository,
        assertReadAccess,
        assertServiceWriteAccess,
    }
}

describe('DeploymentScalePreviewService', () => {
    it('previews an allowed scale with current count, bounds and ceiling, writing nothing', async () => {
        const { run, scale, assertReadAccess, assertServiceWriteAccess } =
            setup({
                builderConfig: {
                    autoscaling: {
                        enabled: true,
                        minReplicas: 0,
                        maxReplicas: 4,
                        targetCpuPercent: 70,
                    },
                },
            })

        const preview = await run(3)

        expect(preview).toMatchObject({
            serviceId: '11111111-1111-4111-8111-111111111111',
            serviceName: 'deployer-p-s',
            currentReplicas: 2,
            targetReplicas: 3,
            environment: 'production',
            environmentMinReplicas: 1,
            environmentMaxReplicas: 10,
            autoscalingCeiling: 4,
            autoscalingMinReplicas: 0,
            quotaLimitReplicas: null,
            quotaAllowed: true,
            scaleToZeroAllowed: true,
            scaleToZeroSource: 'autoscaling-min-replicas-zero',
            allowed: true,
            refusalCode: null,
            refusalReason: null,
        })
        expect(preview.capacity.status).toBe('unknown')
        expect(preview.capacity.fits).toBeNull()
        expect(preview.capacity.reason).toContain('cannot be evaluated')
        expect(assertReadAccess).toHaveBeenCalledOnce()
        expect(assertServiceWriteAccess).not.toHaveBeenCalled()
        expect(scale).not.toHaveBeenCalled()
    })

    it('previews a draft service as refused with service_draft and never reads the seed or engine', async () => {
        const { run, scale, repository } = setup({ serviceState: 'draft' })

        const preview = await run(2)

        expect(preview.allowed).toBe(false)
        expect(preview.refusalCode).toBe('service_draft')
        expect(preview.refusalReason).toBe(SERVICE_DRAFT_REASON)
        expect(repository.getServiceDeployState).toHaveBeenCalled()
        expect(repository.getRuntimeConfigurationSeed).not.toHaveBeenCalled()
        expect(scale).not.toHaveBeenCalled()
    })

    it('allows a preview when the service state is absent (null legacy row)', async () => {
        const { run } = setup({ serviceState: null })

        const preview = await run(2)

        expect(preview.allowed).toBe(true)
        expect(preview.refusalCode).toBeNull()
    })

    it('refuses above the autoscaling ceiling with the typed code and sentence', async () => {
        const { run, scale } = setup({
            builderConfig: {
                autoscaling: {
                    enabled: true,
                    minReplicas: 1,
                    maxReplicas: 4,
                    targetCpuPercent: 70,
                },
            },
        })

        const preview = await run(5)

        expect(preview.allowed).toBe(false)
        expect(preview.refusalCode).toBe('above_autoscale_ceiling')
        expect(preview.refusalReason).toContain('autoscaling ceiling of 4')
        expect(scale).not.toHaveBeenCalled()
    })

    it('refuses below the environment minimum', async () => {
        const { run } = setup({
            replicas: { min: 2, desired: 2, max: 6 },
        })

        const preview = await run(1)

        expect(preview.refusalCode).toBe('below_environment_minimum')
        expect(preview.refusalReason).toContain('allowed range 2–6')
        expect(preview.refusalReason).toContain("environment 'production'")
    })

    it('refuses scale-to-zero when neither declaration exists', async () => {
        const { run } = setup({
            replicas: { min: 0, desired: 1, max: 10 },
        })

        const preview = await run(0)

        expect(preview.allowed).toBe(false)
        expect(preview.scaleToZeroAllowed).toBe(false)
        expect(preview.scaleToZeroSource).toBe('none')
        expect(preview.refusalCode).toBe('scale_to_zero_not_declared')
        expect(preview.refusalReason).toContain('builderConfig.autoscaling')
        expect(preview.refusalReason).toContain('builderConfig.autoSleep')
    })

    it('allows scale-to-zero declared by autoSleep applyTo all', async () => {
        const { run } = setup({
            replicas: { min: 0, desired: 1, max: 10 },
            builderConfig: {
                autoSleep: { enabled: true, applyTo: 'all' },
            },
        })

        const preview = await run(0)

        expect(preview.allowed).toBe(true)
        expect(preview.scaleToZeroAllowed).toBe(true)
        expect(preview.scaleToZeroSource).toBe('auto-sleep')
    })

    it('reports the project quota verdict and refuses above it', async () => {
        const { run } = setup({
            projectSettings: { maxReplicasPerService: 2 },
        })

        const preview = await run(3)

        expect(preview.quotaLimitReplicas).toBe(2)
        expect(preview.quotaAllowed).toBe(false)
        expect(preview.refusalCode).toBe('quota_exceeded')
        expect(preview.refusalReason).toContain('project quota of 2')
    })

    it('reports no successful deployment with null current count and reason', async () => {
        const { run } = setup({ latest: null })

        const preview = await run(2)

        expect(preview.allowed).toBe(false)
        expect(preview.refusalCode).toBe('no_successful_deployment')
        expect(preview.serviceName).toBeNull()
        expect(preview.currentReplicas).toBeNull()
        expect(preview.currentReplicasReason).toContain(
            'no successful deployment'
        )
    })

    it('reports a non-swarm service', async () => {
        const { run } = setup({
            latest: {
                id: 'dep-1',
                containerName: 'x',
                environment: 'production',
                metadata: null,
            },
        })

        const preview = await run(2)

        expect(preview.allowed).toBe(false)
        expect(preview.refusalCode).toBe('non_swarm_service')
        expect(preview.serviceName).toBeNull()
    })

    it('reports null current replicas when inspect fails, without refusing on it', async () => {
        const { run } = setup({
            inspectFails: true,
            replicas: { min: 0, desired: 1, max: 10 },
        })

        const preview = await run(2)

        expect(preview.currentReplicas).toBeNull()
        expect(preview.currentReplicasReason).toContain('could not inspect')
        expect(preview.allowed).toBe(true)
    })

    it('reports known capacity headroom exceeded from engine data', async () => {
        const { run } = setup({
            inspectSummary: {
                ID: 'svc-1',
                Spec: {
                    Name: 'deployer-p-s',
                    Mode: { Replicated: { Replicas: 1 } },
                    TaskTemplate: {
                        Resources: {
                            Limits: {
                                NanoCPUs: 2_000_000_000,
                                MemoryBytes: 2 * 1024 * 1024 * 1024,
                            },
                        },
                    },
                },
            },
            nodes: [
                {
                    ID: 'node-1',
                    Spec: { Availability: 'active' },
                    Description: {
                        Resources: {
                            NanoCPUs: 4_000_000_000,
                            MemoryBytes: 8 * 1024 * 1024 * 1024,
                        },
                    },
                },
            ],
            services: [],
        })

        const preview = await run(3)

        expect(preview.capacity).toMatchObject({
            status: 'known',
            fits: false,
            eligibleNodeCount: 1,
            totalCpuNanoCpus: 4_000_000_000,
            projectedCpuNanoCpus: 6_000_000_000,
        })
        expect(preview.allowed).toBe(false)
        expect(preview.refusalCode).toBe('capacity_exceeded')
    })
})

describe('scale guardrail helpers', () => {
    it('honours an environmentAutoSleep override disabling auto-sleep', () => {
        const declaration = resolveScaleToZeroDeclaration(
            {
                autoSleep: { enabled: true, applyTo: 'all' },
                environmentAutoSleep: {
                    production: { enabled: false },
                },
            },
            'production'
        )

        expect(declaration.allowed).toBe(false)
        expect(declaration.source).toBe('none')
        expect(declaration.reason).toContain('explicitly disabled')
    })

    it('excludes drained and paused nodes from capacity totals', () => {
        const totals = nodeCapacityTotals([
            {
                ID: 'node-1',
                Spec: { Availability: 'active' },
                Description: {
                    Resources: {
                        NanoCPUs: 2_000_000_000,
                        MemoryBytes: 1024,
                    },
                },
            },
            {
                ID: 'node-2',
                Spec: { Availability: 'drain' },
                Description: {
                    Resources: {
                        NanoCPUs: 9_000_000_000,
                        MemoryBytes: 9999,
                    },
                },
            },
            {
                ID: 'node-3',
                Spec: { Availability: 'pause' },
                Description: {
                    Resources: {
                        NanoCPUs: 9_000_000_000,
                        MemoryBytes: 9999,
                    },
                },
            },
        ])

        expect(totals.eligibleNodeCount).toBe(1)
        expect(totals.totalCpuNanoCpus).toBe(2_000_000_000)
        expect(totals.totalMemoryBytes).toBe(1024)
    })

    it('makes reserved capacity unknown when another service reports no limits', () => {
        const reserved = reservedCapacityFromServices(
            [
                {
                    ID: 'svc-9',
                    Spec: {
                        Name: 'other',
                        Mode: { Replicated: { Replicas: 2 } },
                    },
                },
            ],
            { id: 'svc-1', name: 'deployer-p-s' }
        )

        expect(reserved.cpuNanoCpus).toBeNull()
        expect(reserved.memoryBytes).toBeNull()
        expect(reserved.unknownReasons.join(' ')).toContain('other')
    })

    it('evaluates capacity as unknown when totals are missing', () => {
        const report = evaluateCapacity(
            {
                eligibleNodeCount: null,
                totalCpuNanoCpus: null,
                totalMemoryBytes: null,
                reservedOtherCpuNanoCpus: null,
                reservedOtherMemoryBytes: null,
                perReplicaCpuNanoCpus: null,
                perReplicaMemoryBytes: null,
                unknownReason: 'the engine did not list nodes',
            },
            3
        )

        expect(report.status).toBe('unknown')
        expect(report.fits).toBeNull()
        expect(report.reason).toContain('cannot be evaluated')
    })
})
