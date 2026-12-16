import { Effect, Result } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { isDomainError } from '@n0safe-labs/effect-core'

import type {
    GitProviderCapabilities,
    GitProviderConnectionRow,
} from '@deployer/schema/global/platform/git-provider-connection'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { EdgeProviderRegistry } from '@deployer/shared/core/modules/edge/edge-provider.registry'
import { EgressService } from '@deployer/shared/core/modules/egress/egress.service'
import { ClusterSettings } from '@deployer/shared/core/modules/mesh-node/cluster-settings/cluster-settings'
import { IngressLanesService } from '@deployer/shared/core/modules/platform-ingress/services/ingress-lanes/ingress-lanes.service'
import { ReachabilityService } from '@deployer/shared/core/modules/reachability/services/reachability.service'

import { FleetDb } from '@/core/database/fleet-db'
import { GitHub } from '@/core/ports/github.port'
import { PublicAccessPoint } from '@/core/ports/public-access-point.port'

import {
    GitProviderConnectionsStore,
    type GitProviderConnectionsStoreShape,
} from '../../repositories/git-provider-connections.repository'
import {
    GitProviderClientRegistry,
    type GitProviderClientRegistryShape,
} from '../git-provider-client/git-provider-client.registry'
import {
    GitProviderApiError,
    type GitProviderConnectionSecrets,
    type GitProviderProbeResult,
} from '../git-provider.types'

import { GitProviderConnectionsService } from './git-provider-connections.service'

const CAPABILITIES: GitProviderCapabilities = {
    repositoryRead: true,
    branchRead: true,
    webhookRegistration: true,
    statusWrite: true,
    checkRuns: true,
}

const row = (
    overrides: Partial<GitProviderConnectionRow> = {}
): GitProviderConnectionRow => ({
    id: 'conn-1',
    name: 'primary',
    provider: 'github',
    baseUrl: 'https://api.github.com',
    authKind: 'app',
    accountLogin: 'acme',
    username: null,
    appId: '1234',
    clientId: 'Iv1.client',
    installationId: '42',
    privateKey: 'private-key',
    clientSecret: 'client-secret',
    accessToken: null,
    webhookSecret: 'webhook-secret',
    webhookId: null,
    webhookUrl: null,
    legacyAppId: 'legacy-1',
    capabilities: CAPABILITIES,
    status: 'connected',
    statusDetail: null,
    lastProbedAt: new Date('2026-12-01T00:00:00Z'),
    isActive: true,
    createdBy: 'user-1',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-01T00:00:00Z'),
    ...overrides,
})

type TestContext =
    | GitProviderConnectionsStore
    | GitProviderClientRegistry
    | PublicAccessPoint
    | ReachabilityService
    | IngressLanesService
    | EdgeProviderRegistry
    | ClusterSettings
    | EgressService
    | GitHub
    | FleetDb
    | DatabasePort

function fakeStore(initial: GitProviderConnectionRow[] = []) {
    const rows = new Map(initial.map((entry) => [entry.id, entry]))
    const shape = {
        list: () => Effect.succeed([...rows.values()]),
        findById: (id: string) => Effect.succeed(rows.get(id) ?? null),
        findActiveByProvider: (provider: string) =>
            Effect.succeed(
                [...rows.values()].filter(
                    (entry) => entry.provider === provider && entry.isActive
                )
            ),
        listWebhookCandidates: (provider: string) =>
            Effect.succeed(
                [...rows.values()]
                    .filter((entry) => entry.provider === provider)
                    .map((entry) => ({
                        id: entry.id,
                        name: entry.name,
                        provider: entry.provider,
                        baseUrl: entry.baseUrl,
                        accountLogin: entry.accountLogin,
                        webhookSecret: entry.webhookSecret,
                    }))
            ),
        create: (values: Partial<GitProviderConnectionRow>) => {
            const created = row({
                ...values,
                id: `conn-${String(rows.size + 1)}`,
                createdAt: new Date('2026-12-02T00:00:00Z'),
                updatedAt: new Date('2026-12-02T00:00:00Z'),
            })
            rows.set(created.id, created)
            return Effect.succeed(created)
        },
        updateById: (id: string, values: Partial<GitProviderConnectionRow>) => {
            const current = rows.get(id)
            if (current === undefined) return Effect.succeed(null)
            const next = { ...current, ...values }
            rows.set(id, next)
            return Effect.succeed(next)
        },
        deleteById: (id: string) => Effect.succeed(rows.delete(id) ? 1 : 0),
        touchProbe: (
            id: string,
            values: {
                status: string
                statusDetail: string | null
                capabilities: GitProviderCapabilities
                accountLogin: string | null
                lastProbedAt: Date
                isActive: boolean
            }
        ) => {
            const current = rows.get(id)
            if (current === undefined) return Effect.succeed(null)
            const next = { ...current, ...values }
            rows.set(id, next)
            return Effect.succeed(next)
        },
        setWebhook: (
            id: string,
            values: {
                webhookId: string | null
                webhookUrl: string | null
                webhookSecret?: string
                statusDetail?: string | null
                updatedAt?: Date
            }
        ) => {
            const current = rows.get(id)
            if (current === undefined) return Effect.succeed(null)
            const next = { ...current, ...values }
            rows.set(id, next)
            return Effect.succeed(next)
        },
    }
    return { shape: shape as unknown as GitProviderConnectionsStoreShape, rows }
}

const connectedProbe = (accountLogin = 'acme'): GitProviderProbeResult => ({
    status: 'connected',
    detail: null,
    accountLogin,
    capabilities: CAPABILITIES,
})

function fakeRegistry(overrides: Partial<GitProviderClientRegistryShape> = {}) {
    const probe = vi.fn(() => Effect.succeed(connectedProbe()))
    const shape = {
        probe,
        listRepositories: vi.fn(() =>
            Effect.succeed({ repositories: [], truncated: false })
        ),
        listBranches: vi.fn(() => Effect.succeed([])),
        registerWebhook: vi.fn(
            (
                _connection: GitProviderConnectionSecrets,
                _repositoryFullName: string,
                url: string
            ) =>
                Effect.succeed({
                    registered: true,
                    webhookId: 'hook-1',
                    url,
                    reason: null,
                })
        ),
        removeWebhook: vi.fn(() => Effect.void),
        postStatus: vi.fn(() =>
            Effect.succeed({ externalId: null, providerSupportsUpdate: true })
        ),
        ...overrides,
    }
    return { shape: shape, probe }
}

/** The node's public address, as the reachability port answers it. */
const ACCESS_POINT = {
    getAccessPoint: () =>
        Effect.succeed({
            configured: true,
            publicUrl: 'https://api.example.com',
            reachable: true,
        }),
}

/** Every fake a connection use case needs, in one place. */
const provideAll = <A, E>(
    effect: Effect.Effect<A, E, TestContext>,
    deps: {
        store: GitProviderConnectionsStoreShape
        registry: GitProviderClientRegistryShape
    }
): Effect.Effect<A, E> =>
    effect.pipe(
        Effect.provideService(GitProviderConnectionsStore, deps.store),
        Effect.provideService(GitProviderClientRegistry, deps.registry),
        Effect.provideService(PublicAccessPoint, ACCESS_POINT as never),
        Effect.provideService(ReachabilityService, {} as never),
        Effect.provideService(IngressLanesService, {} as never),
        Effect.provideService(EdgeProviderRegistry, {} as never),
        Effect.provideService(ClusterSettings, {} as never),
        Effect.provideService(EgressService, {} as never),
        Effect.provideService(GitHub, {} as never),
        Effect.provideService(FleetDb, {} as never),
        Effect.provideService(DatabasePort, {} as never)
    )

const run = <A, E>(
    effect: Effect.Effect<A, E, TestContext>,
    deps: {
        store: GitProviderConnectionsStoreShape
        registry: GitProviderClientRegistryShape
    }
): Promise<A> => Effect.runPromise(provideAll(effect, deps))

const failureTag = async <A, E>(
    effect: Effect.Effect<A, E, TestContext>,
    deps: {
        store: GitProviderConnectionsStoreShape
        registry: GitProviderClientRegistryShape
    }
): Promise<string | null> => {
    const result = await Effect.runPromise(
        Effect.result(provideAll(effect, deps))
    )
    if (!Result.isFailure(result)) return null
    return isDomainError(result.failure) ? result.failure._tag : null
}

describe('GitProviderConnectionsService.create', () => {
    it('stores the connection and persists a successful probe', async () => {
        const store = fakeStore()
        const registry = fakeRegistry()
        const service = new GitProviderConnectionsService.live()

        const result = await run(
            service.create(
                {
                    name: 'primary',
                    provider: 'github',
                    authKind: 'app',
                    appId: '1234',
                    clientId: 'Iv1.client',
                    clientSecret: 'client-secret',
                    privateKey: 'private-key',
                },
                'user-1'
            ),
            { store: store.shape, registry: registry.shape }
        )

        expect(result.connection.status).toBe('connected')
        expect(result.connection.baseUrl).toBe('https://api.github.com')
        expect(result.probe.capabilities.checkRuns).toBe(true)
        const persisted = store.rows.get('conn-1')
        expect(persisted?.status).toBe('connected')
        expect(persisted?.isActive).toBe(true)
        expect(persisted?.lastProbedAt).toBeInstanceOf(Date)
        expect(persisted?.createdBy).toBe('user-1')
    })

    it('persists and returns an unauthorized probe instead of throwing', async () => {
        const store = fakeStore()
        const registry = fakeRegistry({
            probe: vi.fn(() =>
                Effect.fail(
                    new GitProviderApiError(
                        'unauthorized',
                        'github answered 401',
                        'github',
                        401
                    )
                )
            ),
        })
        const service = new GitProviderConnectionsService.live()

        const result = await run(
            service.create(
                {
                    name: 'primary',
                    provider: 'github',
                    authKind: 'app',
                    appId: '1234',
                    clientId: 'Iv1.client',
                    clientSecret: 'client-secret',
                    privateKey: 'private-key',
                },
                null
            ),
            { store: store.shape, registry: registry.shape }
        )

        expect(result.connection.status).toBe('unauthorized')
        expect(result.connection.isActive).toBe(false)
        expect(result.probe.status).toBe('unauthorized')
        expect(store.rows.get('conn-1')?.status).toBe('unauthorized')
    })
})

describe('GitProviderConnectionsService.registerWebhook', () => {
    it('registers against the public access point URL', async () => {
        const store = fakeStore([row()])
        const registry = fakeRegistry()
        const service = new GitProviderConnectionsService.live()

        const result = await run(
            service.registerWebhook('conn-1', 'acme/app'),
            { store: store.shape, registry: registry.shape }
        )

        expect(result.registered).toBe(true)
        const register = registry.shape.registerWebhook as unknown as {
            mock: { calls: [unknown, string, string][] }
        }
        expect(register.mock.calls[0]?.[2]).toBe(
            'https://api.example.com/webhooks/git-providers/github'
        )
        expect(store.rows.get('conn-1')?.webhookUrl).toBe(
            'https://api.example.com/webhooks/git-providers/github'
        )
        expect(store.rows.get('conn-1')?.webhookSecret).toBe('webhook-secret')
    })
})

describe('GitProviderConnectionsService.registerWebhook for other providers', () => {
    it('scopes the webhook path to Bitbucket and Gitea too', async () => {
        for (const provider of ['bitbucket', 'gitea'] as const) {
            const store = fakeStore([
                row({
                    provider,
                    authKind: 'token',
                    appId: null,
                    privateKey: null,
                    clientSecret: null,
                    accessToken: 'token',
                    username: null,
                    accountLogin: 'acme',
                }),
            ])
            const registry = fakeRegistry()
            const service = new GitProviderConnectionsService.live()

            const result = await run(
                service.registerWebhook('conn-1', 'acme/app'),
                { store: store.shape, registry: registry.shape }
            )

            expect(result.registered).toBe(true)
            const register = registry.shape.registerWebhook as unknown as {
                mock: { calls: [unknown, string, string][] }
            }
            expect(register.mock.calls.at(-1)?.[2]).toBe(
                `https://api.example.com/webhooks/git-providers/${provider}`
            )
            expect(store.rows.get('conn-1')?.webhookUrl).toBe(
                `https://api.example.com/webhooks/git-providers/${provider}`
            )
        }
    })
})

describe('GitProviderConnectionsService reads', () => {
    it('exposes the mirrored legacy app id on list and get', async () => {
        const store = fakeStore([row({ legacyAppId: 'legacy-1' })])
        const registry = fakeRegistry()
        const service = new GitProviderConnectionsService.live()

        const listed = await run(service.list(), {
            store: store.shape,
            registry: registry.shape,
        })
        const got = await run(service.get('conn-1'), {
            store: store.shape,
            registry: registry.shape,
        })

        expect(listed[0]?.legacyAppId).toBe('legacy-1')
        expect(got.legacyAppId).toBe('legacy-1')
    })

    it('refuses repository listing for a not_configured connection', async () => {
        const store = fakeStore([row({ status: 'not_configured' })])
        const registry = fakeRegistry()
        const service = new GitProviderConnectionsService.live()

        const tag = await failureTag(service.listRepositories('conn-1', {}), {
            store: store.shape,
            registry: registry.shape,
        })
        expect(tag).toBe('GitProviderNotConnected')
        expect(registry.shape.listRepositories).not.toHaveBeenCalled()
    })

    it('refuses repository listing for an unauthorized connection', async () => {
        const store = fakeStore([
            row({ status: 'unauthorized', isActive: false }),
        ])
        const registry = fakeRegistry()
        const service = new GitProviderConnectionsService.live()

        const tag = await failureTag(service.listRepositories('conn-1', {}), {
            store: store.shape,
            registry: registry.shape,
        })
        expect(tag).toBe('GitProviderUnauthorized')
    })

    it('returns repositories from a connected connection', async () => {
        const store = fakeStore([row()])
        const repository = {
            id: '7',
            owner: 'acme',
            name: 'app',
            fullName: 'acme/app',
            url: 'https://github.com/acme/app',
            private: true,
            defaultBranch: 'main',
            description: null,
            updatedAt: null,
        }
        const registry = fakeRegistry({
            listRepositories: vi.fn(() =>
                Effect.succeed({
                    repositories: [repository, repository],
                    truncated: false,
                })
            ),
        })
        const service = new GitProviderConnectionsService.live()

        const result = await run(
            service.listRepositories('conn-1', { limit: 1 }),
            { store: store.shape, registry: registry.shape }
        )

        expect(result.repositories).toHaveLength(1)
        expect(result.truncated).toBe(true)
    })
})

describe('GitProviderConnectionsService.update', () => {
    it('keeps a credential the patch omits', async () => {
        const store = fakeStore([
            row({
                authKind: 'token',
                accessToken: 'stored-token',
                privateKey: null,
                clientSecret: null,
                appId: null,
                clientId: null,
                installationId: null,
            }),
        ])
        const registry = fakeRegistry()
        const service = new GitProviderConnectionsService.live()

        const result = await run(
            service.update('conn-1', { name: 'renamed' }),
            { store: store.shape, registry: registry.shape }
        )

        expect(result.connection.name).toBe('renamed')
        expect(store.rows.get('conn-1')?.accessToken).toBe('stored-token')
        const probed = registry.shape.probe as unknown as {
            mock: { calls: [GitProviderConnectionSecrets][] }
        }
        expect(probed.mock.calls[0]?.[0]?.accessToken).toBe('stored-token')
    })
})

describe('GitProviderConnectionsService.remove', () => {
    it('is idempotent', async () => {
        const store = fakeStore([row()])
        const registry = fakeRegistry()
        const service = new GitProviderConnectionsService.live()

        const first = await run(service.remove('conn-1'), {
            store: store.shape,
            registry: registry.shape,
        })
        expect(first).toEqual({
            id: 'conn-1',
            removed: true,
            alreadyGone: false,
        })

        const second = await run(service.remove('conn-1'), {
            store: store.shape,
            registry: registry.shape,
        })
        expect(second).toEqual({
            id: 'conn-1',
            removed: false,
            alreadyGone: true,
        })
    })
})
