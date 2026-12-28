import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    BffClient,
    type BffEffectClient,
    type BffClientShape,
} from '../../client/bff-client'
import { CredentialStore } from '../../client/credential-store'
import { AccessCommandService } from './access/access.service'
import { AuditCommandService } from './audit/audit.service'
import { BackupsCommandService } from './backups/backups.service'
import { DeploymentsCommandService } from './deployments/deployments.service'
import { DomainsCommandService } from './domains/domains.service'
import { ProjectsCommandService } from './projects/projects.service'
import { ServicesCommandService } from './services/services.service'

import type { CredentialStoreShape } from '../../client/credential-store'

const store = {} as CredentialStoreShape

function bffWith(client: unknown): BffClientShape {
    return {
        connect: () =>
            Effect.succeed({
                apiUrl: 'http://bff.test',
                profile: null,
                credential: null,
                client: client as BffEffectClient,
            }),
    }
}

function run<A, E>(
    effect: Effect.Effect<A, E, BffClient | CredentialStore>,
    client: unknown
): Promise<A> {
    return Effect.runPromise(
        effect.pipe(
            Effect.provideService(BffClient, bffWith(client)),
            Effect.provideService(CredentialStore, store)
        )
    )
}

const release = {
    id: 'r1',
    name: 'run r1',
    serviceId: 's1',
    serviceName: 'api',
    projectId: 'p1',
    projectName: 'Shop',
    environment: 'production',
    status: 'success',
    source: 'git',
    branch: 'main',
    commit: null,
    pullRequestNumber: null,
    fileName: null,
    image: 'ghcr.io/acme/api:1',
    imageDigest: null,
    domainUrl: null,
    accessUrl: null,
    triggeredBy: null,
    createdAt: '2026-12-04T00:00:00.000Z',
    finishedAt: null,
    durationMs: null,
    progressPercent: null,
    summary: null,
    inFlight: false,
    canCancel: false,
    canRetry: true,
    rollbackTargets: [],
}

describe('Effect BFF client', () => {
    it('drives authenticated commands through the contract Effect client', async () => {
        const calls: { url: URL; init: RequestInit; input: RequestInfo }[] = []
        const originalFetch = globalThis.fetch
        globalThis.fetch = ((input: RequestInfo, init: RequestInit) => {
            calls.push({
                url: new URL(input instanceof Request ? input.url : input),
                init,
                input,
            })
            return Promise.resolve(
                new Response(
                    JSON.stringify({
                        items: [],
                        total: 0,
                        service: null,
                        notChecked: [],
                        generatedAt: '2026-12-04T00:00:00.000Z',
                    }),
                    {
                        status: 200,
                        headers: { 'content-type': 'application/json' },
                    }
                )
            )
        }) as typeof globalThis.fetch

        try {
            const storeWithCredential = {
                resolve: () =>
                    Effect.succeed({
                        apiUrl: 'http://bff.test',
                        profile: 'default',
                        credential: {
                            apiUrl: 'http://bff.test',
                            token: 'dk_abcdefghijklmnop',
                            tokenKind: 'api-key',
                            obtainedVia: 'device',
                            loggedInAt: '2026-12-04T00:00:00.000Z',
                        },
                        source: 'env',
                    }),
            } as unknown as CredentialStoreShape
            const bff = new BffClient.live({ timeoutMs: 2_000 })

            const result = await Effect.runPromise(
                Effect.gen(function* () {
                    const connection = yield* bff.connect()
                    return yield* connection.client.projects.list({
                        query: { limit: 1, offset: 0 },
                    })
                }).pipe(
                    Effect.provideService(CredentialStore, storeWithCredential)
                )
            )

            expect(result.items).toEqual([])
            const call = calls[0]
            expect(call?.url.pathname).toBe('/projects')
            expect(call?.init.redirect).toBe('error')
            const merged = new Headers(
                call?.input instanceof Request ? call.input.headers : undefined
            )
            new Headers(call?.init.headers).forEach((value, key) => {
                merged.set(key, value)
            })
            const headers = Object.fromEntries(merged.entries())
            expect(headers.authorization).toBe('Bearer dk_abcdefghijklmnop')
            expect(headers['x-api-key']).toBe('dk_abcdefghijklmnop')
        } finally {
            globalThis.fetch = originalFetch
        }
    })
})

describe('developer platform command services', () => {
    it('maps cancel, retry and approve to the release actions', async () => {
        const calls: unknown[] = []
        const client = {
            releases: {
                cancel: (input: unknown) => {
                    calls.push(['cancel', input])
                    return Effect.succeed({ id: 'r1', message: 'cancelled' })
                },
                retry: (input: unknown) => {
                    calls.push(['retry', input])
                    return Effect.succeed({ id: 'r2', message: 'retrying' })
                },
                approve: (input: unknown) => {
                    calls.push(['approve', input])
                    return Effect.succeed({
                        id: 'r1',
                        approvalStatus: 'approved',
                        releaseStatus: 'queued',
                    })
                },
                reject: (input: unknown) => {
                    calls.push(['reject', input])
                    return Effect.succeed({
                        id: 'r1',
                        approvalStatus: 'rejected',
                        releaseStatus: 'cancelled',
                    })
                },
            },
        }
        const service = new DeploymentsCommandService.live()

        await run(
            service.cancel({ releaseId: 'r1', reason: 'superseded' }),
            client
        )
        await run(service.retry({ releaseId: 'r1' }), client)
        await run(
            service.approve({ releaseId: 'r1', comment: 'ship it' }),
            client
        )
        await run(
            service.reject({ releaseId: 'r1', reason: 'bad build' }),
            client
        )

        expect(calls).toEqual([
            [
                'cancel',
                { params: { id: 'r1' }, body: { reason: 'superseded' } },
            ],
            ['retry', { params: { id: 'r1' } }],
            ['approve', { params: { id: 'r1' }, body: { comment: 'ship it' } }],
            ['reject', { params: { id: 'r1' }, body: { reason: 'bad build' } }],
        ])
    })

    it('resolves the promotion environment through the release’s service', async () => {
        const calls: unknown[] = []
        const client = {
            releases: {
                get: (input: unknown) => {
                    calls.push(['get', input])
                    return Effect.succeed(release)
                },
                promote: (input: unknown) => {
                    calls.push(['promote', input])
                    return Effect.succeed({ id: 'r2', message: 'promoted' })
                },
            },
            services: {
                environments: () =>
                    Effect.succeed({
                        environments: [
                            {
                                id: 'env-staging',
                                name: 'staging',
                                slug: 'staging',
                            },
                        ],
                    }),
            },
        }
        const service = new DeploymentsCommandService.live()

        const result = await run(
            service.promote({
                releaseId: 'r1',
                environment: 'staging',
                note: 'canary',
            }),
            client
        )

        expect(result.data.id).toBe('r2')
        expect(calls).toEqual([
            ['get', { params: { id: 'r1' } }],
            [
                'promote',
                {
                    params: { id: 'r1' },
                    body: { environmentId: 'env-staging', note: 'canary' },
                },
            ],
        ])
    })

    it('maps release set create and preview list to the set/preview routes', async () => {
        const calls: unknown[] = []
        const client = {
            releases: {
                createSet: (input: unknown) => {
                    calls.push(['createSet', input])
                    return Effect.succeed({
                        id: 'set1',
                        projectId: 'p1',
                        environment: 'production',
                        status: 'queued',
                        waves: [],
                        progress: {
                            total: 2,
                            pending: 2,
                            running: 0,
                            succeeded: 0,
                            failed: 0,
                        },
                        requestedServiceIds: ['s1', 's2'],
                        createdAt: '2026-12-04T00:00:00.000Z',
                        finishedAt: null,
                        notChecked: [],
                    })
                },
                previews: (input: unknown) => {
                    calls.push(['previews', input])
                    return Effect.succeed({
                        items: [],
                        notChecked: [],
                        unreadProjects: 0,
                        generatedAt: '2026-12-04T00:00:00.000Z',
                    })
                },
            },
        }
        const service = new DeploymentsCommandService.live()

        await run(
            service.createSet({
                serviceIds: ['s1', 's2'],
                environment: 'production',
                idempotencyKey: 'release-2026-12-04',
            }),
            client
        )
        await run(service.listPreviews({ projectId: 'p1' }), client)

        expect(calls).toEqual([
            [
                'createSet',
                {
                    serviceIds: ['s1', 's2'],
                    environment: 'production',
                    idempotencyKey: 'release-2026-12-04',
                },
            ],
            ['previews', { query: { projectId: 'p1' } }],
        ])
    })

    it('maps domains and platform backups to their BFF procedures', async () => {
        const calls: unknown[] = []
        const client = {
            projects: {
                addDomain: (input: unknown) => {
                    calls.push(['addDomain', input])
                    return Effect.succeed({
                        id: 'd1',
                        domain: 'shop.example.com',
                        method: 'txt_record',
                        recordName: '_deployer.shop',
                        recordValue: 'token',
                        instructions: 'Publish the TXT record.',
                    })
                },
            },
            backups: {
                list: (input: unknown) => {
                    calls.push(['backups', input])
                    return Effect.succeed({
                        backups: [],
                        lastBackup: null,
                        totalSizeBytes: 0,
                        retentionKeep: 7,
                        destination: { configured: false },
                        secondaryDestination: { configured: false },
                        copyCounts: {},
                        encryption: { enabled: false },
                    })
                },
            },
        }

        await run(
            new DomainsCommandService.live().add({
                projectId: 'p1',
                domain: 'shop.example.com',
            }),
            client
        )
        await run(new BackupsCommandService.live().list(), client)

        expect(calls).toEqual([
            [
                'addDomain',
                {
                    params: { projectId: 'p1' },
                    body: {
                        domain: 'shop.example.com',
                        verificationMethod: 'txt_record',
                        isPrimary: false,
                    },
                },
            ],
            ['backups', {}],
        ])
    })

    it('creates projects and services with the BFF input shape', async () => {
        const calls: unknown[] = []
        const client = {
            projects: {
                create: (input: unknown) => {
                    calls.push(['project', input])
                    return Effect.succeed({ id: 'p1', name: 'Shop' })
                },
            },
            services: {
                create: (input: unknown) => {
                    calls.push(['service', input])
                    return Effect.succeed({ id: 's1', name: 'api' })
                },
            },
        }

        await run(
            new ProjectsCommandService.live().create({
                name: 'Shop',
                description: 'Storefront',
            }),
            client
        )
        await run(
            new ServicesCommandService.live().create({
                name: 'api',
                groupId: 'g1',
                source: 'image',
                image: 'ghcr.io/acme/api:1',
                port: 8080,
            }),
            client
        )

        expect(calls).toEqual([
            ['project', { name: 'Shop', description: 'Storefront' }],
            [
                'service',
                {
                    name: 'api',
                    groupId: 'g1',
                    source: 'image',
                    image: 'ghcr.io/acme/api:1',
                    port: 8080,
                },
            ],
        ])
    })

    it('maps the read-only access and audit surfaces', async () => {
        const calls: unknown[] = []
        const client = {
            access: {
                overview: () => {
                    calls.push('access.overview')
                    return Effect.succeed({
                        viewer: {
                            userId: 'u1',
                            role: 'admin',
                            rank: 3,
                            capabilities: [],
                        },
                        stepUp: null,
                        counts: {
                            accounts: 1,
                            suspended: 0,
                            superAdmins: 0,
                            admins: 1,
                            pendingInvitations: 0,
                            platformRoles: 1,
                        },
                        notChecked: [],
                        generatedAt: '2026-12-04T00:00:00.000Z',
                    })
                },
            },
            audit: {
                retention: () => {
                    calls.push('audit.retention')
                    return Effect.succeed({
                        enabled: true,
                        usable: true,
                        retentionDays: 365,
                        minimumRetentionDays: 30,
                        maximumRetentionDays: 3650,
                        rowCap: 1000,
                        cutoff: null,
                        configurationError: null,
                        eventCount: 12,
                        oldest: null,
                        newest: null,
                        checkpointCount: 0,
                        latestCheckpoint: null,
                    })
                },
            },
        }

        await run(new AccessCommandService.live().overview(), client)
        await run(new AuditCommandService.live().retention(), client)

        expect(calls).toEqual(['access.overview', 'audit.retention'])
    })
})
