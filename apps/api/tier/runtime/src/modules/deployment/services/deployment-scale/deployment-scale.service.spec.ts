import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'

import {
    DeploymentRefused,
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
    RuntimeQuotaExceeded,
} from '../../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../ports/deployment.ports'
import { SERVICE_DRAFT_REASON } from '../../rules/service-draft.guard'
import { DeploymentService } from '../deployment/deployment.service'

import {
    DeploymentScaleService,
    resolveSwarmServiceName,
} from './deployment-scale.service'

/**
 * The real DeploymentService module's own relative imports are stale after
 * the services/ move at this branch tip (e.g. '../../../../core/effects' from
 * services/deployment/), so loading it here fails before any test runs.
 * Mock it with a tag registered under the same Effect service identifier
 * ('runtime/DeploymentService'); the scale service yields exactly that tag,
 * and production wiring (deployment.module.ts) provides the real service
 * under it. The mock is test-only scaffolding for this pre-existing break.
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
    metadata: { swarmIdentity: { serviceName: 'deployer-p-s' } },
}

function setup(overrides?: {
    latest?: unknown
    /** Service lifecycle state (`active` | `draft` | null for legacy). */
    serviceState?: string | null
    scale?: ReturnType<typeof vi.fn>
    /** Per-environment replica bounds the fake resolver reports. */
    replicas?: { min: number; desired: number; max: number }
    /** The project settings the quota policy reads. */
    projectSettings?: Record<string, unknown> | null
    /** The service's saved builderConfig (autoscaling / autoSleep declarations). */
    builderConfig?: Record<string, unknown> | null
    /** Overrides for the engine inspect summary the gather reads first. */
    inspectSummary?: Record<string, unknown>
    /** Swarm node summaries, when the fake engine lists nodes. */
    nodes?: readonly Record<string, unknown>[]
    /** Swarm service summaries, when the fake engine lists services. */
    services?: readonly Record<string, unknown>[]
}) {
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
        mergeMetadata: vi.fn(() => Promise.resolve({ id: 'dep-1' })),
    }
    const scale = overrides?.scale ?? vi.fn(() => Effect.void)
    const runningTask = { Status: { State: 'running' } }
    const docker = {
        swarmServices: {
            scale,
            inspect: vi.fn(() =>
                Effect.succeed(overrides?.inspectSummary ?? { ID: 'svc-1' })
            ),
            listTasks: vi.fn(() => Effect.succeed([runningTask, runningTask])),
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
    const bounds = overrides?.replicas ?? { min: 0, desired: 1, max: 10 }
    const accessor = {
        resolveForDeployment: vi.fn(() =>
            Effect.succeed({
                effective: { replicas: bounds },
            })
        ),
    }

    const run = (replicas = 2) =>
        Effect.runPromise(
            Effect.gen(function* () {
                const scaling = yield* DeploymentScaleService
                return yield* scaling.scale({
                    serviceId: '11111111-1111-4111-8111-111111111111',
                    replicas,
                    requesterId: 'user-1',
                    requesterPlatformRole: null,
                })
            }).pipe(
                Effect.provideService(
                    DeploymentScaleService,
                    new DeploymentScaleService.live()
                ),
                Effect.provideService(DeploymentService, {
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

    return { run, scale, repository, assertServiceWriteAccess, accessor }
}

describe('resolveSwarmServiceName', () => {
    it('reads the swarm identity written by the runner', () => {
        expect(resolveSwarmServiceName(latest)).toBe('deployer-p-s')
    })

    it('returns null for a non-swarm deployment', () => {
        expect(
            resolveSwarmServiceName({ containerName: 'x', metadata: null })
        ).toBeNull()
    })
})

describe('DeploymentScaleService', () => {
    it('scales the swarm service and reports running replicas', async () => {
        const { run, scale } = setup()

        const result = await run(2)

        expect(scale).toHaveBeenCalledWith('deployer-p-s', 2)
        expect(result).toMatchObject({
            serviceName: 'deployer-p-s',
            replicas: 2,
            runningReplicas: 2,
        })
    })

    it('requires write access before touching the engine', async () => {
        const { run, scale, assertServiceWriteAccess } = setup()

        await run()

        expect(assertServiceWriteAccess).toHaveBeenCalled()
        expect(scale).toHaveBeenCalled()
    })

    it('refuses a draft service with typed service_draft before reading the seed or touching the engine', async () => {
        const { run, scale, repository } = setup({ serviceState: 'draft' })

        const error = await run(2).catch((failure: unknown) => failure)

        expect(error).toBeInstanceOf(DeploymentRefused)
        expect((error as DeploymentRefused).code).toBe('service_draft')
        expect((error as DeploymentRefused).reason).toBe(SERVICE_DRAFT_REASON)
        expect(repository.getServiceDeployState).toHaveBeenCalled()
        expect(repository.getRuntimeConfigurationSeed).not.toHaveBeenCalled()
        expect(scale).not.toHaveBeenCalled()
    })

    it('allows a scale when the service state is absent (null legacy row)', async () => {
        const { run, scale } = setup({ serviceState: null })

        await run(2)

        expect(scale).toHaveBeenCalledWith('deployer-p-s', 2)
    })

    it('refuses a service with no successful deployment', async () => {
        const { run } = setup({ latest: null })

        await expect(run()).rejects.toBeInstanceOf(RuntimeNotFound)
    })

    it('refuses a deployment with no swarm identity', async () => {
        const { run } = setup({
            latest: { id: 'dep-1', containerName: 'x', metadata: null },
        })

        await expect(run()).rejects.toBeInstanceOf(RuntimeConflict)
    })

    it('refuses a replica count outside the environment rules (DEPLOY-060)', async () => {
        const { run, scale, accessor } = setup({
            latest: { ...latest, environment: 'production' },
            replicas: { min: 1, desired: 1, max: 3 },
        })

        await expect(run(9)).rejects.toBeInstanceOf(RuntimeInvalid)
        expect(accessor.resolveForDeployment).toHaveBeenCalledOnce()
        expect(scale).not.toHaveBeenCalled()
    })

    it('scales within the environment rules (DEPLOY-060)', async () => {
        const { run, scale } = setup({
            latest: { ...latest, environment: 'production' },
            replicas: { min: 1, desired: 1, max: 3 },
        })

        await run(3)

        expect(scale).toHaveBeenCalledWith('deployer-p-s', 3)
    })

    it('refuses a scale above the project replica quota before touching the engine', async () => {
        const { run, scale } = setup({
            projectSettings: { maxReplicasPerService: 2 },
        })

        await expect(run(3)).rejects.toBeInstanceOf(RuntimeQuotaExceeded)
        expect(scale).not.toHaveBeenCalled()
    })

    it('allows a scale at the project replica quota', async () => {
        const { run, scale } = setup({
            projectSettings: { maxReplicasPerService: 3 },
        })

        await run(3)

        expect(scale).toHaveBeenCalledWith('deployer-p-s', 3)
    })

    it('records the manual scale on the deployment row and reports it', async () => {
        const { run } = setup()

        const result = await run(2)

        expect(result.auditRecorded).toBe(true)
    })

    it('refuses a scale below the environment minimum (DEPLOY-060)', async () => {
        const { run, scale } = setup({
            latest: { ...latest, environment: 'production' },
            replicas: { min: 2, desired: 2, max: 5 },
        })

        await expect(run(1)).rejects.toBeInstanceOf(RuntimeInvalid)
        expect(scale).not.toHaveBeenCalled()
    })

    it('refuses a scale above the declared autoscaling ceiling', async () => {
        const { run, scale } = setup({
            builderConfig: {
                autoscaling: {
                    enabled: true,
                    minReplicas: 1,
                    maxReplicas: 3,
                    targetCpuPercent: 70,
                },
            },
        })

        await expect(run(4)).rejects.toBeInstanceOf(RuntimeInvalid)
        expect(scale).not.toHaveBeenCalled()
    })

    it('allows a scale at the declared autoscaling ceiling', async () => {
        const { run, scale } = setup({
            builderConfig: {
                autoscaling: {
                    enabled: true,
                    minReplicas: 1,
                    maxReplicas: 3,
                    targetCpuPercent: 70,
                },
            },
        })

        await run(3)

        expect(scale).toHaveBeenCalledWith('deployer-p-s', 3)
    })

    it('refuses scale-to-zero when the service does not declare it', async () => {
        const { run, scale } = setup({
            latest: { ...latest, environment: 'production' },
            replicas: { min: 0, desired: 1, max: 10 },
        })

        await expect(run(0)).rejects.toBeInstanceOf(RuntimeInvalid)
        expect(scale).not.toHaveBeenCalled()
    })

    it('allows scale-to-zero declared by an autoscaling minReplicas of 0', async () => {
        const { run, scale } = setup({
            latest: { ...latest, environment: 'production' },
            replicas: { min: 0, desired: 1, max: 10 },
            builderConfig: {
                autoscaling: {
                    enabled: true,
                    minReplicas: 0,
                    maxReplicas: 5,
                    targetCpuPercent: 70,
                },
            },
        })

        await run(0)

        expect(scale).toHaveBeenCalledWith('deployer-p-s', 0)
    })

    it("allows scale-to-zero declared by autoSleep applyTo 'all'", async () => {
        const { run, scale } = setup({
            latest: { ...latest, environment: 'production' },
            replicas: { min: 0, desired: 1, max: 10 },
            builderConfig: {
                autoSleep: { enabled: true, applyTo: 'all' },
            },
        })

        await run(0)

        expect(scale).toHaveBeenCalledWith('deployer-p-s', 0)
    })

    it('refuses a known capacity-exceeded scale before touching the engine', async () => {
        const { run, scale } = setup({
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

        await expect(run(3)).rejects.toBeInstanceOf(RuntimeConflict)
        expect(scale).not.toHaveBeenCalled()
    })

    it('allows a scale that fits known node capacity', async () => {
        const { run, scale } = setup({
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

        await run(2)

        expect(scale).toHaveBeenCalledWith('deployer-p-s', 2)
    })
})
