import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import { ProjectRegistryCredentials } from '../project-registry-credentials/project-registry-credentials'
import { ProjectRegistryImageLedger } from '../repositories/project-registry-image-ledger.store'
import { ProjectRegistryScanStore } from '../repositories/project-registry-scan.store'

import { ProjectRegistryImages } from './project-registry-images.service'
import { ProjectRegistryOciClient } from './project-registry-oci.client'

const PROJECT = '22222222-2222-4222-8222-222222222222'
const REPOSITORY = 'ghcr.io/team/app'

type Manifest = {
    digest: string
    mediaType: string | null
    sizeBytes: number
    createdAt: string | null
    body: Record<string, unknown>
}

function world(
    options: {
        tags?: readonly string[]
        manifests?: Record<string, Manifest | null>
        tagsError?: string
        deleteOutcome?: {
            deleted: boolean
            status: number | null
            reason: string | null
        }
        scan?: {
            scanStatus: 'completed' | 'error'
            scanSummary: Record<string, unknown>
            vulnerabilities: unknown
            lastUpdated: Date
        } | null
    } = {}
) {
    const manifests = options.manifests ?? {
        v1: {
            digest: 'sha256:aaa',
            mediaType: 'application/vnd.oci.image.manifest.v1+json',
            sizeBytes: 12_000,
            createdAt: '2026-12-10T10:00:00.000Z',
            body: {},
        },
    }
    const oci = {
        tags: vi.fn(() =>
            options.tagsError === undefined
                ? Effect.succeed(options.tags ?? ['v1'])
                : Effect.fail(new RuntimeInvalid({ reason: options.tagsError }))
        ),
        manifest: vi.fn((_: unknown, reference: string) =>
            Effect.succeed(manifests[reference] ?? null)
        ),
        deleteManifest: vi.fn(() =>
            Effect.succeed(
                options.deleteOutcome ?? {
                    deleted: true,
                    status: 202,
                    reason: null,
                }
            )
        ),
    }
    const credentials = {
        resolveForProjectImage: vi.fn(() =>
            Effect.succeed({
                credential: {
                    host: 'ghcr.io',
                    username: 'deployer',
                    password: 'secret',
                },
                projectCredentialId: 'cred-1',
            })
        ),
        markUsed: vi.fn(() => Effect.void),
    }
    const ledger = {
        listProjectImages: vi.fn(() =>
            Effect.succeed([
                {
                    image: `${REPOSITORY}:v1`,
                    digest: 'sha256:aaa',
                    deploymentId: '44444444-4444-4444-8444-444444444444',
                    serviceId: '55555555-5555-4555-8555-555555555555',
                    createdAt: new Date('2026-12-10T10:00:00.000Z'),
                },
            ])
        ),
    }
    const scans = {
        latestFor: vi.fn(() => Effect.succeed(options.scan ?? null)),
    }
    const service = new ProjectRegistryImages.live()
    const run = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(ProjectRegistryOciClient, oci as never),
                Effect.provideService(
                    ProjectRegistryCredentials,
                    credentials as never
                ),
                Effect.provideService(
                    ProjectRegistryImageLedger,
                    ledger as never
                ),
                Effect.provideService(ProjectRegistryScanStore, scans as never)
            ) as Effect.Effect<A, E>
        )
    return { service, run, oci, credentials, ledger, scans }
}

describe('project registry image listing', () => {
    it('resolves the project’s tags through the registry and the ledger digest', async () => {
        const { service, run } = world()

        const result = await run(
            service.list(PROJECT, { projectId: PROJECT, limit: 50 })
        )

        expect(result.registryError).toBeNull()
        expect(result.repositories).toEqual([REPOSITORY])
        expect(result.images).toHaveLength(1)
        expect(result.images[0]).toMatchObject({
            reference: `${REPOSITORY}:v1`,
            repository: REPOSITORY,
            tag: 'v1',
            digest: 'sha256:aaa',
            sizeBytes: 12_000,
            deploymentId: '44444444-4444-4444-8444-444444444444',
            serviceId: '55555555-5555-4555-8555-555555555555',
            resolved: true,
        })
    })

    it('falls back to the ledger with registryError when the registry cannot list', async () => {
        const { service, run } = world({
            tagsError: 'The registry answered 405.',
        })

        const result = await run(
            service.list(PROJECT, { projectId: PROJECT, limit: 50 })
        )

        expect(result.registryError).toContain('405')
        expect(result.repositories).toEqual([REPOSITORY])
        expect(result.images).toHaveLength(1)
        expect(result.images[0]).toMatchObject({
            digest: 'sha256:aaa',
            resolved: false,
            sizeBytes: null,
        })
    })

    it('refuses a repository the project never built', async () => {
        const { service, run } = world()

        const result = await run(
            service.list(PROJECT, {
                projectId: PROJECT,
                repository: 'ghcr.io/other/app',
                limit: 50,
            })
        )

        expect(result.images).toEqual([])
        expect(result.repositories).toEqual([])
    })
})

describe('project registry image inspection', () => {
    it('maps a stored scan to the real counts and carries the ledger scope', async () => {
        const { service, run } = world({
            scan: {
                scanStatus: 'completed',
                lastUpdated: new Date('2026-12-12T10:00:00.000Z'),
                scanSummary: {
                    scannedAt: '2026-12-12T09:00:00.000Z',
                    scanners: [
                        {
                            scanner: 'trivy',
                            status: 'completed',
                            findingsCount: 1,
                        },
                    ],
                },
                vulnerabilities: [
                    {
                        id: 'CVE-9',
                        severity: 'high',
                        packageName: 'libc',
                        currentVersion: '2.0',
                        fixedVersion: '2.1',
                        description: 'libc flaw',
                    },
                ],
            },
        })

        const result = await run(
            service.inspect(PROJECT, {
                repository: REPOSITORY,
                reference: 'v1',
            })
        )

        expect(result.image).toMatchObject({
            reference: `${REPOSITORY}:v1`,
            digest: 'sha256:aaa',
            resolved: true,
            deploymentId: '44444444-4444-4444-8444-444444444444',
        })
        expect(result.manifestDigest).toBe('sha256:aaa')
        expect(result.vulnerabilities.status).toBe('scanned')
        expect(result.vulnerabilities.counts.high).toBe(1)
        expect(result.vulnerabilities.findings[0]).toMatchObject({
            id: 'CVE-9',
            package: 'libc',
            fixedIn: '2.1',
        })
        expect(result.artifact).toBeNull()
        expect(result.registryError).toBeNull()
    })

    it('returns status unavailable and the manual command for an unscanned digest', async () => {
        const { service, run } = world()

        const result = await run(
            service.inspect(PROJECT, {
                repository: REPOSITORY,
                reference: 'v1',
            })
        )

        expect(result.vulnerabilities.status).toBe('unavailable')
        expect(result.vulnerabilities.manualCommand).toContain('trivy image')
        expect(result.vulnerabilities.counts).toEqual({
            critical: 0,
            high: 0,
            medium: 0,
            low: 0,
            unknown: 0,
        })
    })
})

describe('project registry mutations', () => {
    it('reports a refused tag delete instead of success', async () => {
        const { service, run } = world({
            deleteOutcome: {
                deleted: false,
                status: 405,
                reason: 'This registry does not permit manifest deletion (405 Method Not Allowed).',
            },
        })

        const result = await run(
            service.deleteTag(PROJECT, {
                repository: REPOSITORY,
                tag: 'v1',
            })
        )

        expect(result).toMatchObject({
            repository: REPOSITORY,
            tag: 'v1',
            deleted: false,
        })
        expect(result.reason).toContain('405')
    })

    it('deletes by digest only after the registry resolves the tag', async () => {
        const { service, run, oci } = world()

        const result = await run(
            service.deleteTag(PROJECT, {
                repository: REPOSITORY,
                tag: 'v1',
            })
        )

        expect(result.deleted).toBe(true)
        expect(oci.deleteManifest).toHaveBeenCalledWith(
            expect.objectContaining({
                host: 'ghcr.io',
                repository: 'team/app',
            }),
            'sha256:aaa'
        )
    })

    it('plans retention by keepLast and never deletes on dry-run', async () => {
        const { service, run, oci } = world({
            tags: ['v3', 'v2', 'v1', 'legacy'],
            manifests: {
                v3: {
                    digest: 'sha256:3',
                    mediaType: null,
                    sizeBytes: 1,
                    createdAt: '2026-12-12T10:00:00.000Z',
                    body: {},
                },
                v2: {
                    digest: 'sha256:2',
                    mediaType: null,
                    sizeBytes: 1,
                    createdAt: '2026-12-11T10:00:00.000Z',
                    body: {},
                },
                v1: {
                    digest: 'sha256:1',
                    mediaType: null,
                    sizeBytes: 1,
                    createdAt: '2026-12-01T10:00:00.000Z',
                    body: {},
                },
                legacy: {
                    digest: 'sha256:x',
                    mediaType: null,
                    sizeBytes: 1,
                    createdAt: null,
                    body: {},
                },
            },
        })

        const result = await run(
            service.gc(PROJECT, {
                projectId: PROJECT,
                dryRun: true,
                keepLast: 2,
                olderThanDays: null,
            })
        )

        expect(result.dryRun).toBe(true)
        expect(result.candidates.map((entry) => entry.tag).sort()).toEqual([
            'v1',
        ])
        expect(result.refused.map((entry) => entry.tag)).toEqual(['legacy'])
        expect(result.deleted).toEqual([])
        expect(result.reclaimedBytes).toBeNull()
        expect(oci.deleteManifest).not.toHaveBeenCalled()
    })

    it('deletes candidate manifests when not dry-run and reports refusals', async () => {
        const { service, run, oci } = world({
            tags: ['v2', 'v1'],
            deleteOutcome: { deleted: true, status: 202, reason: null },
            manifests: {
                v2: {
                    digest: 'sha256:2',
                    mediaType: null,
                    sizeBytes: 1,
                    createdAt: '2026-12-12T10:00:00.000Z',
                    body: {},
                },
                v1: {
                    digest: 'sha256:1',
                    mediaType: null,
                    sizeBytes: 1,
                    createdAt: '2026-12-01T10:00:00.000Z',
                    body: {},
                },
            },
        })

        const result = await run(
            service.gc(PROJECT, {
                projectId: PROJECT,
                dryRun: false,
                keepLast: 1,
                olderThanDays: null,
            })
        )

        expect(result.deleted).toEqual([{ repository: REPOSITORY, tag: 'v1' }])
        expect(oci.deleteManifest).toHaveBeenCalledOnce()
    })

    it('never deletes anything when a listing failed', async () => {
        const { service, run, oci } = world({
            tagsError: 'The registry is unreachable.',
        })

        const result = await run(
            service.gc(PROJECT, {
                projectId: PROJECT,
                dryRun: false,
                keepLast: 1,
                olderThanDays: null,
            })
        )

        expect(result.registryError).toContain('unreachable')
        expect(result.deleted).toEqual([])
        expect(oci.deleteManifest).not.toHaveBeenCalled()
    })
})
