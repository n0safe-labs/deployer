import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'

import { DeploymentRefused } from '../../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../ports/deployment.ports'

import {
    evaluateScaleGuardrails,
    type ScaleGuardrailFacts,
} from './deployment-scale.guardrails'
import { DeploymentScalePreviewService } from './deployment-scale-preview.service'
import {
    DeploymentScaleService,
    withDefaultReplicasFallback,
} from './deployment-scale.service'

import { DeploymentService } from '../deployment/deployment.service'

/**
 * Same test-only mock as the sibling scale specs: the real DeploymentService
 * module cannot load here yet, so the mock registers the same Effect service
 * identifier the scale services yield.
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

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = '22222222-2222-4222-8222-222222222222'

const latest = {
    id: 'dep-1',
    containerName: 'deployer-p-s',
    environment: 'staging',
    metadata: { swarmIdentity: { serviceName: 'deployer-p-s' } },
}

function makeFacts(
    overrides: Partial<ScaleGuardrailFacts> = {}
): ScaleGuardrailFacts {
    return {
        serviceId: SERVICE_ID,
        targetReplicas: 2,
        serviceName: 'deployer-p-s',
        structuralRefusal: null,
        currentReplicas: 1,
        currentReplicasReason: null,
        environment: 'staging',
        environmentActive: true,
        environmentActiveReason: null,
        environmentMinReplicas: 1,
        environmentMaxReplicas: 3,
        environmentBoundsReason: null,
        autoscalingMinReplicas: null,
        autoscalingMaxReplicas: null,
        autoscalingReason: null,
        quotaLimitReplicas: null,
        quotaViolation: null,
        quotaReason: null,
        scaleToZero: { allowed: false, source: 'none', reason: 'not declared' },
        capacity: {
            eligibleNodeCount: null,
            totalCpuNanoCpus: null,
            totalMemoryBytes: null,
            reservedOtherCpuNanoCpus: null,
            reservedOtherMemoryBytes: null,
            perReplicaCpuNanoCpus: null,
            perReplicaMemoryBytes: null,
            unknownReason: 'unknown',
        },
        ...overrides,
    }
}

describe('evaluateScaleGuardrails environment pause (E03)', () => {
    it('refuses a paused environment with the typed code and sentence', () => {
        const verdict = evaluateScaleGuardrails(
            makeFacts({ environmentActive: false })
        )

        expect(verdict.allowed).toBe(false)
        expect(verdict.refusalCode).toBe('environment_paused')
        expect(verdict.refusalReason).toBe(
            "Environment 'staging' is paused (environment_paused); resume it before changing replicas."
        )
    })

    it('evaluates pause BEFORE replica-bound refusals', () => {
        const verdict = evaluateScaleGuardrails(
            makeFacts({
                environmentActive: false,
                targetReplicas: 99,
                environmentMaxReplicas: 3,
            })
        )

        expect(verdict.refusalCode).toBe('environment_paused')
    })

    it('does not refuse when the pause state is unknown (null)', () => {
        const verdict = evaluateScaleGuardrails(
            makeFacts({
                environmentActive: null,
                environmentActiveReason: 'no environment row was found',
            })
        )

        expect(verdict.allowed).toBe(true)
        expect(verdict.environmentActive).toBeNull()
        expect(verdict.environmentActiveReason).toContain('no environment row')
    })
})

describe('withDefaultReplicasFallback (E03)', () => {
    it('fills an empty per-environment rule from the project default', () => {
        const effective = withDefaultReplicasFallback(
            {
                defaultReplicas: { min: 2, max: 5 },
                environments: { staging: {} },
            },
            'staging'
        )

        expect(effective).toMatchObject({
            environments: { staging: { replicas: { min: 2, max: 5 } } },
        })
    })

    it('fills a missing per-environment rule from the project default', () => {
        const effective = withDefaultReplicasFallback(
            { defaultReplicas: { min: 1, max: 4 } },
            'production'
        )

        expect(effective).toMatchObject({
            environments: { production: { replicas: { min: 1, max: 4 } } },
        })
    })

    it('leaves an environment rule with its own bound untouched', () => {
        const settings = {
            defaultReplicas: { min: 2, max: 5 },
            environments: { staging: { replicas: { min: 0, max: 9 } } },
        }

        expect(withDefaultReplicasFallback(settings, 'staging')).toBe(settings)
    })

    it('leaves settings without a usable default untouched', () => {
        const settings = { environments: { staging: {} } }

        expect(withDefaultReplicasFallback(settings, 'staging')).toBe(settings)
        expect(withDefaultReplicasFallback(null, 'staging')).toBeNull()
    })
})

function setup(overrides?: {
    environmentActive?: { isActive: boolean; name: string } | null
    projectSettings?: Record<string, unknown> | null
    replicas?: { min: number; desired: number; max: number }
}) {
    const scale = vi.fn(() => Effect.void)
    const repository = {
        findLatestSuccessfulDeployment: vi.fn(() => Promise.resolve(latest)),
        getRuntimeConfigurationSeed: vi.fn(() =>
            Promise.resolve({
                projectId: PROJECT_ID,
                projectSettings: overrides?.projectSettings ?? null,
                service: { providerId: 'github', builderConfig: null },
            })
        ),
        findEnvironmentActiveState: vi.fn(() =>
            Promise.resolve(
                overrides?.environmentActive === undefined
                    ? { isActive: true, name: 'staging' }
                    : overrides.environmentActive
            )
        ),
        mergeMetadata: vi.fn(() => Promise.resolve({ id: 'dep-1' })),
    }
    const docker = {
        swarmServices: {
            scale,
            inspect: vi.fn(() =>
                Effect.succeed({
                    ID: 'svc-1',
                    Spec: {
                        Name: 'deployer-p-s',
                        Mode: { Replicated: { Replicas: 1 } },
                    },
                })
            ),
            listTasks: vi.fn(() => Effect.succeed([])),
        },
    }
    const bounds = overrides?.replicas ?? { min: 1, desired: 1, max: 10 }
    const resolvedInputs: unknown[] = []
    const accessor = {
        resolveForDeployment: vi.fn((input: unknown) => {
            resolvedInputs.push(input)
            return Effect.succeed({ effective: { replicas: bounds } })
        }),
    }
    const services = {
        assertReadAccess: () => Effect.void,
        assertServiceWriteAccess: () => Effect.void,
    }

    const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
            Effect.provideService(DeploymentService, services as never),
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

    // Call the `.live` implementations directly instead of yielding the
    // service tags: the tags' static shapes are broken by the pre-existing
    // `deployment.service` import cascade (the sibling specs carry the same
    // errors), and a direct call needs no tag iteration or provision.
    const runScale = (replicas = 2) =>
        Effect.runPromise(
            provide(
                new DeploymentScaleService.live().scale({
                    serviceId: SERVICE_ID,
                    replicas,
                    requesterId: 'user-1',
                    requesterPlatformRole: null,
                })
            )
        )

    const runPreview = (replicas = 2) =>
        Effect.runPromise(
            provide(
                new DeploymentScalePreviewService.live().preview({
                    serviceId: SERVICE_ID,
                    replicas,
                    requesterId: 'user-1',
                    requesterPlatformRole: null,
                })
            )
        )

    return {
        runScale,
        runPreview,
        scale,
        repository,
        accessor,
        resolvedInputs,
    }
}

describe('E03 pause gate through the scale services', () => {
    it('apply refuses with DeploymentRefused environment_inactive carrying environment_paused', async () => {
        const { runScale, scale, repository } = setup({
            environmentActive: { isActive: false, name: 'staging' },
            replicas: { min: 1, desired: 1, max: 3 },
        })

        const error = await runScale(9).catch((cause: unknown) => cause)

        expect(repository.findEnvironmentActiveState).toHaveBeenCalledWith(
            PROJECT_ID,
            'staging'
        )
        expect(error).toBeInstanceOf(DeploymentRefused)
        expect((error as DeploymentRefused).code).toBe('environment_inactive')
        expect((error as DeploymentRefused).reason).toBe(
            "Environment 'staging' is paused (environment_paused); resume it before changing replicas."
        )
        expect(scale).not.toHaveBeenCalled()
    })

    it('preview refuses with the guardrail environment_paused code', async () => {
        const { runPreview, scale } = setup({
            environmentActive: { isActive: false, name: 'staging' },
        })

        const preview = await runPreview(2)

        expect(preview.allowed).toBe(false)
        expect(preview.refusalCode).toBe('environment_paused')
        expect(preview.refusalReason).toContain('(environment_paused)')
        expect(preview.environmentActive).toBe(false)
        expect(scale).not.toHaveBeenCalled()
    })

    it('an unknown environment row is not paused', async () => {
        const { runPreview } = setup({ environmentActive: null })

        const preview = await runPreview(2)

        expect(preview.allowed).toBe(true)
        expect(preview.environmentActive).toBeNull()
        expect(preview.environmentActiveReason).toContain(
            'not refused on pause grounds'
        )
    })

    it('hands the resolver project settings with the default replicas filled in', async () => {
        const { runScale, resolvedInputs } = setup({
            projectSettings: {
                defaultReplicas: { min: 2, max: 6 },
                environments: { staging: {} },
            },
        })

        await runScale(3)

        expect(resolvedInputs).toHaveLength(1)
        expect(resolvedInputs[0]).toMatchObject({
            projectSettings: {
                environments: {
                    staging: { replicas: { min: 2, max: 6 } },
                },
            },
        })
    })
})
