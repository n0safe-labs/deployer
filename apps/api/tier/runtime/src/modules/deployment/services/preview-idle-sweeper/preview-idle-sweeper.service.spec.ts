import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { TraefikConfigRefresher } from '@deployer/shared/core/modules/traefik/services/traefik-config-refresher/traefik-config-refresher.service'

import { DeploymentRepositoryPort } from '../../ports/deployment.ports'

import { DeploymentPreviewService } from '../deployment-preview.service'
import { DeploymentService } from '../deployment/deployment.service'
import { PreviewIdleSweeper } from './preview-idle-sweeper.service'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const DEPLOYMENT_ID = '22222222-2222-4222-8222-222222222222'

const MINUTE = 60_000

function sealedAutoSleep(policy: Record<string, unknown>) {
    return { plan: { runtimeRunnerOptions: { autoSleep: policy } } }
}

function previewRow(input: {
    lastAccessedAt?: string
    policy?: Record<string, unknown> | null
    createdAt?: Date
    triggeredBy?: string | null
}) {
    return {
        preview: {
            id: 'preview-1',
            subdomain: 'app-pr-1',
            fullDomain: 'app-pr-1.preview.example.com',
            metadata:
                input.lastAccessedAt === undefined
                    ? null
                    : { lastAccessedAt: input.lastAccessedAt },
            createdAt: input.createdAt ?? new Date(Date.now() - 60 * MINUTE),
        },
        deployment: {
            id: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            environment: 'preview',
            status: 'success',
            triggeredBy:
                input.triggeredBy === undefined ? 'user-1' : input.triggeredBy,
            createdAt: (
                input.createdAt ?? new Date(Date.now() - 60 * MINUTE)
            ).toISOString(),
            metadata: null,
            releaseManifest:
                input.policy === null
                    ? null
                    : sealedAutoSleep(input.policy ?? {}),
        },
    }
}

function stableDeployment(input: {
    id?: string
    policy?: Record<string, unknown> | null
    createdAt?: Date
    metadata?: Record<string, unknown> | null
}) {
    return {
        id: input.id ?? DEPLOYMENT_ID,
        serviceId: SERVICE_ID,
        environment: 'production',
        status: 'success',
        triggeredBy: 'user-1',
        createdAt: (
            input.createdAt ?? new Date(Date.now() - 60 * MINUTE)
        ).toISOString(),
        metadata: input.metadata ?? null,
        releaseManifest:
            input.policy === null ? null : sealedAutoSleep(input.policy ?? {}),
    }
}

function setup(options: { previews?: unknown[]; stable?: unknown[] }) {
    const sleep = vi.fn(() =>
        Effect.succeed({
            deploymentId: DEPLOYMENT_ID,
            sleeping: true,
            stopped: 1,
        })
    )
    const repository = {
        listActivePreviewsWithDeployments: vi.fn(() =>
            Effect.succeed(options.previews ?? [])
        ),
        listLatestSuccessfulNonPreviewDeployments: vi.fn(() =>
            Effect.succeed(options.stable ?? [])
        ),
    }

    const sweep = () =>
        Effect.runPromise(
            Effect.gen(function* () {
                const sweeper = yield* PreviewIdleSweeper
                return yield* sweeper.sweep()
            }).pipe(
                Effect.provideService(
                    PreviewIdleSweeper,
                    new PreviewIdleSweeper.live()
                ),
                Effect.provideService(
                    DeploymentRepositoryPort,
                    repository as never
                ),
                Effect.provideService(DeploymentPreviewService, {
                    sleep,
                } as never),
                // `sleep` is faked, so these are only the requirements of the
                // real service method; none of them is yielded.
                Effect.provideService(DeploymentService, {} as never),
                Effect.provideService(ProjectAccessRepository, {} as never),
                Effect.provideService(DockerEngine, {} as never),
                Effect.provideService(TraefikConfigRefresher, {
                    refresh: vi.fn(),
                } as never)
            )
        )

    return { sweep, sleep, repository }
}

describe('PreviewIdleSweeper selection', () => {
    it('sleeps a preview with no policy after the platform idle timeout', async () => {
        const { sweep, sleep } = setup({
            previews: [
                previewRow({
                    lastAccessedAt: new Date(
                        Date.now() - 60 * MINUTE
                    ).toISOString(),
                }),
            ],
        })

        await expect(sweep()).resolves.toBe(1)
        expect(sleep).toHaveBeenCalledWith(DEPLOYMENT_ID, 'user-1', 'operator')
    })

    it('keeps a recently visited preview awake', async () => {
        const { sweep, sleep } = setup({
            previews: [
                previewRow({
                    lastAccessedAt: new Date(Date.now() - 5_000).toISOString(),
                }),
            ],
        })

        await expect(sweep()).resolves.toBe(0)
        expect(sleep).not.toHaveBeenCalled()
    })

    it('sleeps a webhook-created preview as a platform actor', async () => {
        const { sweep, sleep } = setup({
            previews: [
                previewRow({
                    triggeredBy: null,
                    lastAccessedAt: new Date(
                        Date.now() - 60 * MINUTE
                    ).toISOString(),
                }),
            ],
        })

        await expect(sweep()).resolves.toBe(1)
        expect(sleep).toHaveBeenCalledWith(
            DEPLOYMENT_ID,
            'system:preview-idle-sweeper',
            'operator'
        )
    })

    it('does not sleep a stable deployment whose policy is preview-only', async () => {
        const { sweep, sleep } = setup({
            stable: [
                stableDeployment({
                    policy: {
                        enabled: true,
                        idleSeconds: 60,
                        applyTo: 'previews',
                    },
                }),
            ],
        })

        await expect(sweep()).resolves.toBe(0)
        expect(sleep).not.toHaveBeenCalled()
    })

    it('sleeps a stable deployment opted in with applyTo: all', async () => {
        const { sweep, sleep } = setup({
            stable: [
                stableDeployment({
                    policy: {
                        enabled: true,
                        idleSeconds: 60,
                        applyTo: 'all',
                    },
                }),
            ],
        })

        await expect(sweep()).resolves.toBe(1)
        expect(sleep).toHaveBeenCalledWith(DEPLOYMENT_ID, 'user-1', 'operator')
    })

    it('honours enabled: false for a stable deployment', async () => {
        const { sweep, sleep } = setup({
            stable: [
                stableDeployment({
                    policy: {
                        enabled: false,
                        idleSeconds: 60,
                        applyTo: 'all',
                    },
                }),
            ],
        })

        await expect(sweep()).resolves.toBe(0)
        expect(sleep).not.toHaveBeenCalled()
    })
})

describe('PreviewIdleSweeper stable access clock', () => {
    it('falls back to the deployment creation time when no access was recorded', async () => {
        const { sweep, sleep } = setup({
            stable: [
                stableDeployment({
                    policy: {
                        enabled: true,
                        idleSeconds: 60,
                        applyTo: 'all',
                    },
                    createdAt: new Date(Date.now() - 60 * MINUTE),
                    metadata: null,
                }),
            ],
        })

        await expect(sweep()).resolves.toBe(1)
        expect(sleep).toHaveBeenCalled()
    })

    it('keeps a stable deployment awake when its own access timestamp is recent', async () => {
        const { sweep, sleep } = setup({
            stable: [
                stableDeployment({
                    policy: {
                        enabled: true,
                        idleSeconds: 60,
                        applyTo: 'all',
                    },
                    createdAt: new Date(Date.now() - 60 * MINUTE),
                    metadata: {
                        autoSleepAccess: {
                            at: new Date(Date.now() - 5_000).toISOString(),
                        },
                    },
                }),
            ],
        })

        await expect(sweep()).resolves.toBe(0)
        expect(sleep).not.toHaveBeenCalled()
    })

    it('ignores a deployment whose access timestamp is stale, not its updatedAt', async () => {
        const { sweep, sleep } = setup({
            stable: [
                stableDeployment({
                    policy: {
                        enabled: true,
                        idleSeconds: 60,
                        applyTo: 'all',
                    },
                    createdAt: new Date(Date.now() - 60 * MINUTE),
                    metadata: {
                        autoSleepAccess: {
                            at: new Date(
                                Date.now() - 30 * MINUTE
                            ).toISOString(),
                        },
                    },
                }),
            ],
        })

        await expect(sweep()).resolves.toBe(1)
        expect(sleep).toHaveBeenCalled()
    })

    it('skips a deployment that is already asleep', async () => {
        const { sweep, sleep } = setup({
            stable: [
                stableDeployment({
                    policy: {
                        enabled: true,
                        idleSeconds: 60,
                        applyTo: 'all',
                    },
                    metadata: {
                        previewSleep: {
                            at: new Date().toISOString(),
                            image: 'app:latest',
                            containerName: 'api-production',
                            port: null,
                        },
                    },
                }),
            ],
        })

        await expect(sweep()).resolves.toBe(0)
        expect(sleep).not.toHaveBeenCalled()
    })
})
