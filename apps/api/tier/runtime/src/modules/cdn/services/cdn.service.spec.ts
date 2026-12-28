import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type {
    CdnConfigurationRow,
    CdnPurgeRow,
} from '@deployer/schema/global/runtime/cdn'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import {
    CdnPurgeProviderPort,
    type CdnPurgeProviderShape,
    type CdnProviderOutcome,
} from '../cdn.provider'
import { CdnRepository } from '../repositories/cdn.repository'

import { CdnService } from './cdn.service'

/**
 * The purge rules that matter: nothing is sent for a declarative configuration
 * or an unpublished host, and a provider 2xx is the only "purged" row.
 */

const AT = new Date('2026-12-09T12:00:00.000Z')

const configuration = (
    overrides: Partial<CdnConfigurationRow> = {}
): CdnConfigurationRow => ({
    id: '11111111-1111-4111-8111-111111111111',
    organizationId: '00000000-0000-0000-0000-000000000001',
    projectId: null,
    host: 'www.example.com',
    provider: 'http',
    defaultTtlSeconds: 3600,
    cacheRules: [],
    enabled: true,
    rowVersion: 1,
    createdBy: 'user-1',
    updatedBy: 'user-1',
    createdAt: AT,
    updatedAt: AT,
    ...overrides,
})

const publishedDocument = {
    envKind: 'production',
    lane: 'public',
    hash: 'hash-1',
    publishedAt: AT,
    document: {
        http: {
            routers: {
                web: { rule: 'Host(`www.example.com`) && PathPrefix(`/`)' },
            },
        },
    },
}

function harness(
    options: {
        readonly config?: CdnConfigurationRow
        readonly documents?: readonly unknown[] | null
        readonly outcome?: CdnProviderOutcome
    } = {}
) {
    const config = options.config ?? configuration()
    const purges: CdnPurgeRow[] = []
    const repository = {
        find: vi.fn(() => Effect.succeed(config)),
        activeIngressDocuments: vi.fn(() =>
            options.documents === null
                ? Effect.fail(
                      new StorageFailure({
                          cause: new Error('ingress ledger unavailable'),
                      })
                  )
                : Effect.succeed(options.documents ?? [publishedDocument])
        ),
        createPurge: vi.fn((input: Omit<CdnPurgeRow, 'id' | 'createdAt'>) => {
            const created: CdnPurgeRow = {
                ...input,
                id: `purge-${String(purges.length + 1)}`,
                createdAt: AT,
            }
            purges.push(created)
            return Effect.succeed(created)
        }),
        listPurges: vi.fn(() => Effect.succeed(purges)),
        list: vi.fn(() => Effect.succeed([config])),
        findByHost: vi.fn(() => Effect.succeed(null)),
        findProjectScope: vi.fn(() => Effect.succeed(null)),
        create: vi.fn(() => Effect.succeed(config)),
        update: vi.fn(() => Effect.succeed(config)),
        remove: vi.fn(() => Effect.succeed(true)),
    }
    const provider: CdnPurgeProviderShape = {
        configured: () => true,
        purge: vi.fn(() =>
            Effect.succeed(
                options.outcome ?? {
                    status: 'purged' as const,
                    detail: { statusCode: 200 },
                }
            )
        ),
    }
    const access = {
        assertProjectAccess: vi.fn(() => Effect.succeed({})),
    }
    return { repository, provider, access, purges }
}

function withServices<A, E, R>(
    h: ReturnType<typeof harness>,
    effect: Effect.Effect<A, E, R>
) {
    return effect.pipe(
        Effect.provideService(CdnService, new CdnService.live()),
        Effect.provideService(CdnRepository, h.repository as never),
        Effect.provideService(CdnPurgeProviderPort, h.provider),
        Effect.provideService(ProjectAccessService, h.access as never)
    )
}

const run = <A, E, R>(
    h: ReturnType<typeof harness>,
    effect: Effect.Effect<A, E, R>
) => Effect.runPromise(withServices(h, effect) as Effect.Effect<A, E>)

describe('CdnService purge', () => {
    it('refuses a declarative configuration without calling the provider', async () => {
        const h = harness({
            config: configuration({ provider: 'none' }),
        })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* CdnService
                return yield* service.purge({
                    id: '11111111-1111-4111-8111-111111111111',
                    kind: 'all',
                    targets: [],
                    requesterId: 'user-1',
                })
            })
        )

        expect(result).toMatchObject({
            outcome: 'refused',
            reasonCode: 'not_configured',
        })
        expect(h.provider.purge).not.toHaveBeenCalled()
        expect(h.purges[0]).toMatchObject({
            outcome: 'refused',
            reasonCode: 'not_configured',
            kind: 'all',
        })
    })

    it('does not call the provider for a host the ingress does not publish', async () => {
        const h = harness({ documents: [] })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* CdnService
                return yield* service.purge({
                    id: '11111111-1111-4111-8111-111111111111',
                    kind: 'path',
                    targets: ['/assets/*'],
                    requesterId: 'user-1',
                })
            })
        )

        expect(result).toMatchObject({
            outcome: 'refused',
            reasonCode: 'invalid_target',
        })
        expect(result.detail.reason).toContain('not served')
        expect(h.provider.purge).not.toHaveBeenCalled()
        expect(h.purges[0]).toMatchObject({
            outcome: 'refused',
            reasonCode: 'invalid_target',
        })
    })

    it('refuses instead of guessing when the ingress ledger cannot be read', async () => {
        const h = harness({ documents: null })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* CdnService
                return yield* service.purge({
                    id: '11111111-1111-4111-8111-111111111111',
                    kind: 'all',
                    targets: [],
                    requesterId: 'user-1',
                })
            })
        )

        expect(result).toMatchObject({
            outcome: 'refused',
            reasonCode: 'invalid_target',
        })
        expect(result.detail.reason).toContain('could not be read')
        expect(h.provider.purge).not.toHaveBeenCalled()
    })

    it('sends one call for a published host and records purged only on 2xx', async () => {
        const h = harness()
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* CdnService
                return yield* service.purge({
                    id: '11111111-1111-4111-8111-111111111111',
                    kind: 'path',
                    targets: ['/assets/*'],
                    requesterId: 'user-1',
                })
            })
        )

        expect(result).toMatchObject({
            outcome: 'purged',
            reasonCode: null,
        })
        expect(h.provider.purge).toHaveBeenCalledWith({
            host: 'www.example.com',
            kind: 'path',
            targets: ['/assets/*'],
        })
        expect(h.purges[0]).toMatchObject({
            outcome: 'purged',
            reasonCode: null,
            targets: ['/assets/*'],
            actor: 'user-1',
        })
    })

    it('records a provider failure without claiming a purge', async () => {
        const h = harness({
            outcome: {
                status: 'failed',
                reasonCode: 'provider_rejected',
                detail: { statusCode: 500 },
            },
        })
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* CdnService
                return yield* service.purge({
                    id: '11111111-1111-4111-8111-111111111111',
                    kind: 'tag',
                    targets: ['release-42'],
                    requesterId: 'user-1',
                })
            })
        )

        expect(result).toMatchObject({
            outcome: 'failed',
            reasonCode: 'provider_rejected',
        })
        expect(h.purges[0]).toMatchObject({
            outcome: 'failed',
            reasonCode: 'provider_rejected',
        })
    })
})

describe('CdnService status', () => {
    it('reports the union of published hosts and configured hosts honestly', async () => {
        const configured = configuration({
            id: '44444444-4444-4444-8444-444444444444',
            host: 'not-published.example.com',
            provider: 'none',
        })
        const h = harness({
            config: configured,
            documents: [publishedDocument],
        })
        h.repository.list = vi.fn(() =>
            Effect.succeed([
                configuration({
                    id: '55555555-5555-4555-8555-555555555555',
                    host: 'www.example.com',
                }),
                configured,
            ])
        )
        const result = await run(
            h,
            Effect.gen(function* () {
                const service = yield* CdnService
                return yield* service.status({ requesterId: 'user-1' })
            })
        )

        expect(result.providerConfigured).toBe(true)
        expect(result.provider).toBe('http')
        expect(result.publishedHostsKnown).toBe(true)
        expect(result.hosts).toEqual([
            {
                host: 'www.example.com',
                published: true,
                configurationId: '55555555-5555-4555-8555-555555555555',
            },
            {
                host: 'not-published.example.com',
                published: false,
                configurationId: configured.id,
            },
        ])
    })
})
