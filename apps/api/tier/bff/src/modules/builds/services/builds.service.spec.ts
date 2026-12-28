import { Effect, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    BuildArtifact,
    BuildLogLine,
} from '@deployer/bff-contracts/modules/builds'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { BuildsClientsPort } from '../builds.clients.port'

import { BuildsService } from './builds.service'

const PROJECT = '22222222-2222-4222-8222-222222222222'
const ATTEMPT = '33333333-3333-4333-8333-333333333333'

const LINE: BuildLogLine = {
    attemptId: ATTEMPT,
    seq: 4,
    at: '2026-12-13T10:00:00.000Z',
    stream: 'stdout',
    text: 'built image',
    redactions: 0,
}

const ARTIFACT: BuildArtifact = {
    id: '44444444-4444-4444-8444-444444444444',
    attemptId: ATTEMPT,
    deploymentId: null,
    serviceId: null,
    projectId: PROJECT,
    image: 'ghcr.io/team/app:v1',
    digest: 'sha256:aaa',
    digestState: 'recorded',
    digestFailureReason: null,
    sbom: {
        status: 'generated',
        format: 'spdx-json',
        generator: 'syft',
        packageCount: 3,
        documentSha256: 'hash',
        reason: null,
        manualCommand: null,
    },
    provenance: {
        status: 'missing',
        predicateType: null,
        documentSha256: null,
        builder: null,
        reason: null,
        manualCommand: null,
    },
    signature: { status: 'skipped', detail: null },
    createdAt: '2026-12-13T10:00:00.000Z',
}

function observableOf(value: BuildLogLine) {
    return {
        subscribe(observer: {
            next: (line: BuildLogLine) => void
            complete: () => void
        }) {
            observer.next(value)
            observer.complete()
            return { unsubscribe: () => undefined }
        },
    }
}

function world(runtime: Record<string, unknown>) {
    const bindEffect = vi.fn(() => runtime)
    const screenRead = {
        findProject: vi.fn(() => Effect.succeed({ id: PROJECT })),
        findService: vi.fn(() => Effect.succeed({ id: 'svc' })),
    }
    const service = new BuildsService.live()
    const provide = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(BuildsClientsPort, {
                    bindEffect,
                } as never),
                Effect.provideService(ScreenReadService, screenRead as never)
            ) as Effect.Effect<A, E>
        )
    return { service, bindEffect, screenRead, provide }
}

describe('the builds forwarding surface', () => {
    it('checks project access before forwarding registry reads', async () => {
        const credentials = {
            credentials: vi.fn(() =>
                Effect.succeed({
                    credentials: [
                        {
                            id: 'cred',
                            projectId: PROJECT,
                            name: 'GHCR',
                            host: 'ghcr.io',
                            username: 'deployer',
                            hasPassword: true,
                            isActive: true,
                            lastUsedAt: null,
                            createdAt: '2026-12-01T00:00:00.000Z',
                            updatedAt: '2026-12-01T00:00:00.000Z',
                        },
                    ],
                })
            ),
        }
        const runtime = {
            ...credentials,
            attempts: vi.fn(),
            artifacts: vi.fn(),
        }
        const { service, bindEffect, screenRead, provide } = world(runtime)

        const result = await provide(service.registryCredentials(PROJECT))

        expect(screenRead.findProject).toHaveBeenCalledWith(PROJECT)
        expect(bindEffect).toHaveBeenCalledWith('runtime', expect.anything())
        expect(runtime.credentials).toHaveBeenCalledWith({
            query: { projectId: PROJECT },
        })
        expect(result.credentials[0]).toMatchObject({
            host: 'ghcr.io',
            hasPassword: true,
        })
    })

    it('forwards the save body verbatim (the BFF never reshapes the secret)', async () => {
        const body = {
            projectId: PROJECT,
            name: 'GHCR',
            host: 'ghcr.io',
            username: 'deployer',
            password: 'token',
        }
        const saved = {
            id: 'cred',
            projectId: PROJECT,
            name: 'GHCR',
            host: 'ghcr.io',
            username: 'deployer',
            hasPassword: true,
            isActive: true,
            lastUsedAt: null,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
        }
        const runtime = {
            saveCredential: vi.fn(() => Effect.succeed(saved)),
        }
        const { service, provide } = world(runtime)

        const result = await provide(service.saveRegistryCredential(body))

        expect(runtime.saveCredential).toHaveBeenCalledWith(body)
        expect(result).toBe(saved)
        expect(JSON.stringify(result)).not.toContain('token')
    })

    it('joins the registry inspect with the artifact ledger by digest', async () => {
        const inspect = {
            image: {
                reference: 'ghcr.io/team/app:v1',
                repository: 'ghcr.io/team/app',
                tag: 'v1',
                digest: 'sha256:aaa',
                sizeBytes: 1,
                updatedAt: null,
                deploymentId: null,
                serviceId: null,
                resolved: true,
            },
            tags: [],
            manifestDigest: 'sha256:aaa',
            mediaType: null,
            vulnerabilities: {
                status: 'unavailable' as const,
                scanner: null,
                scannedAt: null,
                counts: {
                    critical: 0,
                    high: 0,
                    medium: 0,
                    low: 0,
                    unknown: 0,
                },
                findings: [],
                reason: 'no scan',
                manualCommand: 'trivy image ref',
            },
            artifact: null,
            registryError: null,
            generatedAt: '2026-12-13T10:00:00.000Z',
        }
        const runtime = {
            image: vi.fn(() => Effect.succeed(inspect)),
            artifacts: vi.fn(() =>
                Effect.succeed({
                    artifacts: [ARTIFACT],
                    nextCursor: null,
                    hasMore: false,
                    generatedAt: '2026-12-13T10:00:00.000Z',
                })
            ),
        }
        const { service, provide } = world(runtime)

        const result = await provide(
            service.registryImage({
                projectId: PROJECT,
                repository: 'ghcr.io/team/app',
                reference: 'v1',
            })
        )

        expect(runtime.image).toHaveBeenCalledOnce()
        expect(runtime.artifacts).toHaveBeenCalledWith({
            query: {
                projectId: PROJECT,
                limit: 100,
            },
        })
        expect(result.artifact).toBe(ARTIFACT)
    })

    it('leaves the artifact null when the builds ledger does not answer', async () => {
        const runtime = {
            image: vi.fn(() =>
                Effect.succeed({
                    image: {
                        reference: 'ghcr.io/team/app:v1',
                        repository: 'ghcr.io/team/app',
                        tag: 'v1',
                        digest: 'sha256:aaa',
                        sizeBytes: 1,
                        updatedAt: null,
                        deploymentId: null,
                        serviceId: null,
                        resolved: true,
                    },
                    tags: [],
                    manifestDigest: 'sha256:aaa',
                    mediaType: null,
                    vulnerabilities: {
                        status: 'unavailable' as const,
                        scanner: null,
                        scannedAt: null,
                        counts: {
                            critical: 0,
                            high: 0,
                            medium: 0,
                            low: 0,
                            unknown: 0,
                        },
                        findings: [],
                        reason: null,
                        manualCommand: null,
                    },
                    artifact: null,
                    registryError: null,
                    generatedAt: '2026-12-13T10:00:00.000Z',
                })
            ),
            artifacts: vi.fn(() => Effect.fail(new Error('builds down'))),
        }
        const { service, provide } = world(runtime)

        const result = await provide(
            service.registryImage({
                projectId: PROJECT,
                repository: 'ghcr.io/team/app',
                reference: 'v1',
            })
        )

        expect(result.artifact).toBeNull()
    })

    it('refuses a tenant-wide attempt list to a non-operator', async () => {
        const runtime = {
            attempts: vi.fn(() =>
                Effect.succeed({
                    attempts: [],
                    nextCursor: null,
                    hasMore: false,
                    generatedAt: '2026-12-13T10:00:00.000Z',
                })
            ),
        }
        const { service, provide } = world(runtime)

        await expect(
            provide(service.attempts({ limit: 30 }, false))
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(runtime.attempts).not.toHaveBeenCalled()
    })

    it('bridges the runtime log observable to a resumable Effect Stream', async () => {
        const runtime = {
            attempt: vi.fn(() =>
                Effect.succeed({
                    id: ATTEMPT,
                    projectId: PROJECT,
                    serviceId: null,
                })
            ),
            logStream: vi.fn(() => Effect.succeed(observableOf(LINE))),
        }
        const { service, provide, screenRead } = world(runtime)

        const stream = await provide(
            service.logStream(ATTEMPT, { afterSeq: 0 }, false)
        )
        const collected = await Effect.runPromise(Stream.runCollect(stream))

        expect(collected).toEqual([LINE])
        expect(screenRead.findProject).toHaveBeenCalledWith(PROJECT)
        expect(runtime.logStream).toHaveBeenCalledWith({
            params: { id: ATTEMPT },
            query: { afterSeq: 0 },
        })
    })
})
