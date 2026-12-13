import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'
import {
    DeploymentRepositoryPort,
    ImageAutoUpdateDeploymentsPort,
} from '../../ports/deployment.ports'

import { DeploymentImageAutoUpdate } from './deployment-image-auto-update.service'
import { RegistryImageDigest } from '../registry-image-digest/registry-image-digest.service'

import type { ImageAutoUpdateCandidate } from '../../repositories/deployment.repository'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const OLD_DIGEST = `sha256:${'a'.repeat(64)}`
const NEW_DIGEST = `sha256:${'b'.repeat(64)}`

function candidate(
    overrides: Partial<{
        providerId: string
        providerConfig: Record<string, unknown> | null
        builderConfig: Record<string, unknown> | null
        metadata: Record<string, unknown> | null
        deployment: Record<string, unknown> | null
    }> = {}
): ImageAutoUpdateCandidate {
    return {
        serviceId: SERVICE_ID,
        providerId: overrides.providerId ?? 'container-registry',
        providerConfig:
            overrides.providerConfig === undefined
                ? { image: 'ghcr.io/acme/app:latest' }
                : overrides.providerConfig,
        builderConfig:
            overrides.builderConfig === undefined
                ? {
                      autoUpdate: { enabled: true, intervalSeconds: 300 },
                  }
                : overrides.builderConfig,
        metadata: overrides.metadata ?? {},
        deployment:
            overrides.deployment === undefined
                ? {
                      id: 'deployment-1',
                      serviceId: SERVICE_ID,
                      environment: 'production',
                      status: 'success',
                      containerImage: 'ghcr.io/acme/app:latest',
                      imageDigest: OLD_DIGEST,
                      releaseManifest: null,
                  }
                : (overrides.deployment as never),
    } as ImageAutoUpdateCandidate
}

function harness(input: {
    candidate?: ImageAutoUpdateCandidate
    freshCandidate?: ImageAutoUpdateCandidate | null
    digest?: string | Error
    latest?: Record<string, unknown> | null
}) {
    const row = input.candidate ?? candidate()
    const digest = input.digest ?? NEW_DIGEST
    const triggerDeploymentForAutoUpdate = vi.fn(() =>
        Effect.succeed({
            id: 'deployment-2',
            status: 'queued' as const,
        })
    )
    const repository = {
        listImageAutoUpdateCandidates: vi.fn(() => Promise.resolve([row])),
        findImageAutoUpdateCandidate: vi.fn(() =>
            Promise.resolve(
                input.freshCandidate === undefined ? row : input.freshCandidate
            )
        ),
        findLatestDeploymentForServiceEnvironment: vi.fn(() =>
            Promise.resolve(
                input.latest === undefined
                    ? {
                          id: 'deployment-1',
                          status: 'success',
                      }
                    : input.latest
            )
        ),
        mergeServiceMetadata: vi.fn(
            (_id: string, _patch: Record<string, unknown>) =>
                Promise.resolve(true)
        ),
        mergeMetadata: vi.fn((_id: string, _patch: Record<string, unknown>) =>
            Promise.resolve(null)
        ),
        recordReleaseArtifact: vi.fn(() => Promise.resolve()),
    }
    const deployments = {
        assertServiceWriteAccess: vi.fn(() => Effect.void),
        triggerDeploymentForAutoUpdate,
    }
    const registry = {
        resolveDigest: vi.fn((image: string) =>
            digest instanceof Error
                ? Effect.fail(
                      new RuntimeInvalid({
                          reason: `registry failed for ${image}: ${digest.message}`,
                      })
                  )
                : Effect.succeed({ digest, source: 'registry' as const })
        ),
    }
    const provide = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
        Effect.runPromise(effect)
    const service = new DeploymentImageAutoUpdate.live()

    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        provide(
            effect.pipe(
                Effect.provideService(
                    DeploymentRepositoryPort,
                    repository as never
                ),
                Effect.provideService(
                    ImageAutoUpdateDeploymentsPort,
                    deployments as never
                ),
                Effect.provideService(RegistryImageDigest, registry as never)
            ) as Effect.Effect<A, E>
        )

    return {
        service,
        run,
        repository,
        deployments,
        registry,
        triggerDeploymentForAutoUpdate,
    }
}

function savedStatus(
    repository: ReturnType<typeof harness>['repository']
): Record<string, unknown> {
    const call = repository.mergeServiceMetadata.mock.calls.at(-1)
    const patch = call?.[1] as
        { autoUpdate?: Record<string, unknown> } | undefined
    return patch?.autoUpdate ?? {}
}

describe('image auto-update sweep (FEAT-069)', () => {
    it('queues a normal deployment when the tag digest changed', async () => {
        const harnessed = harness({})

        const checked = await harnessed.run(harnessed.service.sweep())

        expect(checked).toBe(1)
        expect(harnessed.triggerDeploymentForAutoUpdate).toHaveBeenCalledWith({
            serviceId: SERVICE_ID,
            environment: 'production',
        })
        expect(savedStatus(harnessed.repository)).toMatchObject({
            lastAction: 'updated',
            lastDigest: NEW_DIGEST,
            pendingDeploymentId: 'deployment-2',
        })
        // The checked release and the queued one both carry the status.
        expect(harnessed.repository.mergeMetadata).toHaveBeenCalledWith(
            'deployment-1',
            expect.objectContaining({
                autoUpdate: expect.objectContaining({ lastAction: 'updated' }),
            })
        )
        expect(harnessed.repository.mergeMetadata).toHaveBeenCalledWith(
            'deployment-2',
            expect.objectContaining({
                autoUpdate: expect.objectContaining({ lastAction: 'updated' }),
            })
        )
        // The queued release records the digest itself, so the next check can
        // compare against `image_digest` even for a tag-only runner.
        expect(harnessed.repository.recordReleaseArtifact).toHaveBeenCalledWith(
            'deployment-2',
            {
                image: 'ghcr.io/acme/app:latest',
                digest: NEW_DIGEST,
                recordedAt: expect.any(String),
            }
        )
    })

    it('records unchanged and does not queue anything when the digest matches', async () => {
        const harnessed = harness({ digest: OLD_DIGEST })

        const checked = await harnessed.run(harnessed.service.sweep())

        expect(checked).toBe(1)
        expect(harnessed.triggerDeploymentForAutoUpdate).not.toHaveBeenCalled()
        expect(savedStatus(harnessed.repository)).toMatchObject({
            lastAction: 'unchanged',
            lastDigest: OLD_DIGEST,
        })
    })

    it('does not check a service whose policy is disabled', async () => {
        const harnessed = harness({
            candidate: candidate({
                builderConfig: {
                    autoUpdate: { enabled: false, intervalSeconds: 300 },
                },
            }),
        })

        const checked = await harnessed.run(harnessed.service.sweep())

        expect(checked).toBe(0)
        expect(harnessed.registry.resolveDigest).not.toHaveBeenCalled()
    })

    it('reports a repository source as unsupported and never deploys it', async () => {
        const harnessed = harness({
            candidate: candidate({
                providerId: 'github',
                providerConfig: {
                    sourceUrl: 'https://github.com/acme/app',
                    branch: 'main',
                },
            }),
        })

        const checked = await harnessed.run(harnessed.service.sweep())

        expect(checked).toBe(1)
        expect(harnessed.registry.resolveDigest).not.toHaveBeenCalled()
        expect(harnessed.triggerDeploymentForAutoUpdate).not.toHaveBeenCalled()
        expect(savedStatus(harnessed.repository)).toMatchObject({
            lastAction: 'unsupported',
        })
    })

    it('records a registry failure as failed with a backoff, never unchanged', async () => {
        const harnessed = harness({
            digest: new Error('the registry answered 401'),
        })

        await harnessed.run(harnessed.service.sweep())

        const status = savedStatus(harnessed.repository)
        expect(status).toMatchObject({
            lastAction: 'failed',
            failureCount: 1,
        })
        expect(status.reason).toContain('401')
        expect(harnessed.triggerDeploymentForAutoUpdate).not.toHaveBeenCalled()
        expect(Date.parse(String(status.nextCheckAt))).toBeGreaterThan(
            Date.now()
        )
    })

    it('skips a service still inside its failure backoff', async () => {
        const harnessed = harness({
            candidate: candidate({
                metadata: {
                    autoUpdate: {
                        lastAction: 'failed',
                        failureCount: 2,
                        lastCheckedAt: new Date().toISOString(),
                        nextCheckAt: new Date(
                            Date.now() + 60_000
                        ).toISOString(),
                    },
                },
            }),
        })

        const checked = await harnessed.run(harnessed.service.sweep())

        expect(checked).toBe(0)
        expect(harnessed.registry.resolveDigest).not.toHaveBeenCalled()
    })

    it('does not queue over a deployment that is still in progress', async () => {
        const harnessed = harness({
            latest: { id: 'deployment-in-flight', status: 'building' },
        })

        await harnessed.run(harnessed.service.sweep())

        expect(harnessed.triggerDeploymentForAutoUpdate).not.toHaveBeenCalled()
        expect(savedStatus(harnessed.repository)).toMatchObject({
            lastAction: 'unchanged',
        })
        expect(String(savedStatus(harnessed.repository).reason)).toContain(
            'still building'
        )
    })

    it('never queues a different tag saved while the check ran', async () => {
        const harnessed = harness({
            freshCandidate: candidate({
                providerConfig: { image: 'ghcr.io/acme/app:other' },
            }),
        })

        await harnessed.run(harnessed.service.sweep())

        expect(harnessed.triggerDeploymentForAutoUpdate).not.toHaveBeenCalled()
        expect(savedStatus(harnessed.repository)).toMatchObject({
            lastAction: 'failed',
        })
        expect(String(savedStatus(harnessed.repository).reason)).toContain(
            'changed from'
        )
    })

    it('backs off when the release it queued failed instead of retrying immediately', async () => {
        const harnessed = harness({
            candidate: candidate({
                metadata: {
                    autoUpdate: {
                        lastAction: 'updated',
                        lastDigest: OLD_DIGEST,
                        failureCount: 0,
                        pendingDeploymentId: 'deployment-2',
                    },
                },
            }),
            latest: { id: 'deployment-2', status: 'failed' },
        })

        await harnessed.run(harnessed.service.sweep())

        expect(harnessed.triggerDeploymentForAutoUpdate).not.toHaveBeenCalled()
        expect(savedStatus(harnessed.repository)).toMatchObject({
            lastAction: 'failed',
            failureCount: 1,
        })
    })
})

describe('image auto-update manual check', () => {
    it('checks access and returns the recorded status', async () => {
        const harnessed = harness({})

        const result = await harnessed.run(
            harnessed.service.checkNow(SERVICE_ID, 'user-1', null)
        )

        expect(
            harnessed.deployments.assertServiceWriteAccess
        ).toHaveBeenCalledWith(SERVICE_ID, 'user-1', null)
        expect(result.serviceId).toBe(SERVICE_ID)
        expect(result.status.lastAction).toBe('updated')
        expect(result.message).toContain('queued deployment deployment-2')
    })

    it('records unsupported when the policy is disabled but makes no deployment', async () => {
        const harnessed = harness({
            candidate: candidate({
                builderConfig: {
                    autoUpdate: { enabled: false, intervalSeconds: 300 },
                },
            }),
        })

        const result = await harnessed.run(
            harnessed.service.checkNow(SERVICE_ID, 'user-1', null)
        )

        expect(result.status.lastAction).toBe('unsupported')
        expect(harnessed.triggerDeploymentForAutoUpdate).not.toHaveBeenCalled()
    })
})
