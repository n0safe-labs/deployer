import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeConfigurationAccessorService } from '@deployer/shared/core/modules/configuration/services/runtime-configuration-accessor/runtime-configuration-accessor.service'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'

import { DeploymentRepositoryPort } from '../../ports/deployment.ports'

import { DeploymentRedeployStatusService } from './deployment-redeploy-status.service'
import {
    buildReleaseManifest,
    resolveDeploymentRequest,
    type SavedServiceConfig,
} from '../deployment-request-resolution/deployment-request-resolution'
import { DeploymentService } from '../deployment/deployment.service'

const serviceId = '11111111-1111-4111-8111-111111111111'

const savedService = (): SavedServiceConfig => ({
    providerId: 'github',
    providerConfig: {
        sourceUrl: 'https://github.com/saved/repo',
        branch: 'main',
    },
    builderId: 'manual',
    builderConfig: {},
    port: 8080,
    healthCheckPath: '/health',
    healthCheckInterval: 30,
    healthCheckTimeout: 10,
    healthCheckRetries: 3,
    environmentVariables: null,
    resourceLimits: null,
})

/** The sealed manifest the run in force would have written. */
function sealedManifest(environment: Record<string, string>) {
    return buildReleaseManifest({
        deploymentId: '22222222-2222-4222-8222-222222222222',
        serviceId,
        environment: 'production',
        environmentId: '33333333-3333-4333-8333-333333333333',
        actorUserId: null,
        settings: resolveDeploymentRequest({ service: savedService() }),
        environmentVariables: environment,
        now: new Date('2026-11-17T00:00:00.000Z'),
    })
}

function setup(overrides?: {
    latest?: unknown
    environment?: {
        id: string
        name: string
        type: 'production' | 'staging' | 'preview' | 'development'
        kind: 'stable' | 'preview' | 'ephemeral'
    }
    environmentValues?: Record<string, string>
}) {
    const environment = overrides?.environment ?? {
        id: '33333333-3333-4333-8333-333333333333',
        name: 'production',
        type: 'production' as const,
        kind: 'stable' as const,
    }
    const assertReadAccess = vi.fn(() => Effect.void)
    const repository = {
        getRuntimeConfigurationSeed: vi.fn(() =>
            Effect.succeed({
                projectId: '44444444-4444-4444-8444-444444444444',
                projectSettings: null,
                service: savedService(),
            })
        ),
        resolveEnvironment: vi.fn(() => Effect.succeed(environment)),
        getDeploymentEnforcementSeed: vi.fn(() =>
            Effect.succeed({
                environment: {
                    id: environment.id,
                    isActive: true,
                    kind: environment.kind,
                    rules: null,
                    deploymentConfig: null,
                },
                link: null,
            })
        ),
        findLatestSuccessfulDeployment: vi.fn(() =>
            Effect.succeed(
                overrides?.latest === undefined
                    ? {
                          id: '22222222-2222-4222-8222-222222222222',
                          createdAt: '2026-11-17T00:00:00.000Z',
                          releaseManifest: sealedManifest({
                              API_TOKEN: 'old',
                              PORT: '8080',
                          }),
                      }
                    : overrides.latest
            )
        ),
    }
    const environmentValues = overrides?.environmentValues ?? {
        API_TOKEN: 'old',
        PORT: '8080',
    }
    const accessor = {
        resolveForDeployment: vi.fn(() =>
            Effect.succeed({
                effective: { environment: environmentValues },
            })
        ),
    }

    const run = (environmentRef = 'production') =>
        Effect.runPromise(
            Effect.gen(function* () {
                const status = yield* DeploymentRedeployStatusService
                return yield* status.redeployStatus({
                    serviceId,
                    environment: environmentRef,
                    requesterId: 'user-1',
                    requesterPlatformRole: null,
                })
            }).pipe(
                Effect.provideService(
                    DeploymentRedeployStatusService,
                    new DeploymentRedeployStatusService.live()
                ),
                Effect.provideService(DeploymentService, {
                    assertReadAccess,
                } as never),
                Effect.provideService(
                    DeploymentRepositoryPort,
                    repository as never
                ),
                Effect.provideService(
                    RuntimeConfigurationAccessorService,
                    accessor as never
                ),
                Effect.provideService(ProjectAccessRepository, {} as never)
            )
        )

    return { run, repository, accessor, assertReadAccess, environment }
}

describe('DeploymentRedeployStatusService (PROJ-030)', () => {
    it('reports no redeploy when the saved config and env match the run in force', async () => {
        const { run, assertReadAccess } = setup()

        const result = await run()

        expect(assertReadAccess).toHaveBeenCalled()
        expect(result.needed).toBe(false)
        expect(result.changes).toEqual([])
        expect(result.currentHash).toBe(result.deployedHash)
        expect(result.reason).toContain('matches')
    })

    it('shows the badge and names the env key when a value changed since the run', async () => {
        const { run } = setup({
            environmentValues: { API_TOKEN: 'new', PORT: '8080' },
        })

        const result = await run()

        expect(result.needed).toBe(true)
        expect(result.changes).toEqual([
            { kind: 'environment', key: 'API_TOKEN' },
        ])
        expect(result.currentHash).not.toBe(result.deployedHash)
        expect(JSON.stringify(result)).not.toContain('new')
    })

    it('compares against the run in force for the SAME environment only', async () => {
        const { run, repository, environment } = setup({
            environment: {
                id: '55555555-5555-4555-8555-555555555555',
                name: 'production',
                type: 'production',
                kind: 'stable',
            },
        })

        await run()

        expect(repository.findLatestSuccessfulDeployment).toHaveBeenCalledWith(
            serviceId,
            {
                id: environment.id,
                name: environment.name,
            }
        )
    })

    it('cannot answer for a preview, and says so instead of guessing', async () => {
        const { run, accessor } = setup({
            environment: {
                id: '66666666-6666-4666-8666-666666666666',
                name: 'pr-42',
                type: 'preview',
                kind: 'preview',
            },
        })

        const result = await run('pr-42')

        expect(result.needed).toBeNull()
        expect(result.reason).toContain('per run')
        expect(accessor.resolveForDeployment).not.toHaveBeenCalled()
    })

    it('reports no successful run in the environment', async () => {
        const { run } = setup({ latest: null })

        const result = await run()

        expect(result.needed).toBe(false)
        expect(result.deployedDeploymentId).toBeNull()
        expect(result.reason).toContain('No successful deployment')
    })

    it('cannot compare a run with no sealed config', async () => {
        const { run } = setup({
            latest: {
                id: '22222222-2222-4222-8222-222222222222',
                createdAt: '2026-11-17T00:00:00.000Z',
                releaseManifest: null,
            },
        })

        const result = await run()

        expect(result.needed).toBeNull()
        expect(result.deployedHash).toBeNull()
        expect(result.reason).toContain('no sealed config')
    })
})
