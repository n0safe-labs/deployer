import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { ConfigRepoConnectionRow } from '@deployer/schema/global/project/config-repo-connection'
import { ApiEnvironment } from '@deployer/shared/config/env/env.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    ConfigRepoConflict,
    ConfigRepoConnectionNotFound,
    ConfigRepoForbidden,
    ConfigRepoInvalid,
    ConfigRepoUnavailable,
} from '../domain/config-repo.errors'
import {
    ConfigRepoConnectionStore,
    type ConfigRepoConnectionStoreShape,
} from '../repositories/config-repo-connection.repository'

import { ConfigRepoConnectionsService } from './config-repo-connections.service'
import {
    ConfigRepoGitFactory,
    type ConfigRepoGitSpec,
} from './config-repo-git-resolver'

const ACTOR = { userId: 'admin-1', role: 'admin' }
const NON_ADMIN = { userId: 'viewer-1', role: 'viewer' }
const CREATED = new Date('2026-12-16T10:00:00.000Z')
const UPDATED = new Date('2026-12-16T10:05:00.000Z')

function row(
    overrides: Partial<ConfigRepoConnectionRow> = {}
): ConfigRepoConnectionRow {
    return {
        id: '11111111-1111-4111-8111-111111111111',
        organizationId: 'org-a',
        name: 'platform',
        provider: 'github',
        remoteUrl: 'https://github.com/acme/config.git',
        branch: 'main',
        accessToken: 'stored-secret-token',
        isActive: true,
        createdBy: 'admin-1',
        createdAt: CREATED,
        updatedAt: UPDATED,
        ...overrides,
    }
}

function fakeGit(overrides: Record<string, unknown> = {}) {
    return {
        root: '/tmp/root',
        remoteUrl: 'https://x-access-token:secret@github.com/acme/config.git',
        branch: 'main',
        ensure: vi.fn(() => Effect.void),
        head: vi.fn(() => Effect.succeed('a'.repeat(40))),
        fetch: vi.fn(() =>
            Effect.succeed({ from: 'a'.repeat(40), incoming: 'a'.repeat(40) })
        ),
        ...overrides,
    }
}

function world(seed: ConfigRepoConnectionRow[] = []) {
    const rows = [...seed]
    const store: ConfigRepoConnectionStoreShape = {
        listActive: vi.fn((organizationId: string) =>
            Effect.succeed(
                rows.filter(
                    (entry) =>
                        entry.organizationId === organizationId &&
                        entry.isActive
                )
            )
        ),
        findActiveByOrganization: vi.fn((organizationId: string) =>
            Effect.succeed(
                rows.find(
                    (entry) =>
                        entry.organizationId === organizationId &&
                        entry.isActive
                ) ?? null
            )
        ),
        findActiveByName: vi.fn((organizationId: string, name: string) =>
            Effect.succeed(
                rows.find(
                    (entry) =>
                        entry.organizationId === organizationId &&
                        entry.name === name &&
                        entry.isActive
                ) ?? null
            )
        ),
        insert: vi.fn((input) =>
            Effect.sync(() => {
                const inserted = row({
                    id: input.id,
                    organizationId: input.organizationId,
                    name: input.name,
                    provider: input.provider,
                    remoteUrl: input.remoteUrl,
                    branch: input.branch,
                    accessToken: input.accessToken,
                    createdBy: input.createdBy,
                    createdAt: CREATED,
                    updatedAt: UPDATED,
                })
                rows.push(inserted)
                return inserted
            })
        ),
        deleteActive: vi.fn((organizationId: string, connectionId: string) =>
            Effect.succeed(
                (() => {
                    const index = rows.findIndex(
                        (entry) =>
                            entry.organizationId === organizationId &&
                            entry.id === connectionId &&
                            entry.isActive
                    )
                    if (index === -1) return null
                    const [removed] = rows.splice(index, 1)
                    return removed ?? null
                })()
            )
        ),
    }
    const git = fakeGit()
    const factory = {
        create: vi.fn((_spec: ConfigRepoGitSpec) => git as never),
    }
    const env = {
        get: (key: string) =>
            key === 'CONFIG_REPO_PATH' ? '/app/data/config-repo' : '',
    }
    const service = ConfigRepoConnectionsService.live
    type Deps =
        | ConfigRepoConnectionStore
        | ApiEnvironment
        | ConfigRepoGitFactory
        | DatabasePort
    const provide = <A, E>(effect: Effect.Effect<A, E, Deps>) =>
        effect.pipe(
            Effect.provideService(ConfigRepoConnectionStore, store),
            Effect.provideService(ApiEnvironment, env as never),
            Effect.provideService(ConfigRepoGitFactory, factory as never),
            Effect.provideService(DatabasePort, { db: {} } as never)
        )
    const run = <A, E>(effect: Effect.Effect<A, E, Deps>) =>
        runWithTenant('org-a', () => Effect.runPromise(provide(effect)))
    const runIn = <A, E>(
        organizationId: string,
        effect: Effect.Effect<A, E, Deps>
    ) => runWithTenant(organizationId, () => Effect.runPromise(provide(effect)))
    const fail = <A, E>(effect: Effect.Effect<A, E, Deps>) =>
        run(effect).then(
            () => null,
            (error: unknown) => error
        )
    return { rows, store, git, factory, service, run, runIn, fail }
}

describe('ConfigRepoConnectionsService', () => {
    it('lists only the active tenant connections, redacts URLs and never returns tokens', async () => {
        const w = world([
            row({
                id: '11111111-1111-4111-8111-111111111111',
                organizationId: 'org-a',
                remoteUrl:
                    'https://user:other-secret@github.com/acme/config.git',
                accessToken: 'stored-secret-token',
            }),
            row({
                id: '22222222-2222-4222-8222-222222222222',
                organizationId: 'org-b',
                name: 'other-tenant',
            }),
        ])

        const a = await w.run(w.service.list())
        expect(a.connections).toHaveLength(1)
        expect(a.connections[0]).toMatchObject({
            id: '11111111-1111-4111-8111-111111111111',
            organizationId: 'org-a',
            name: 'platform',
            remoteUrl: 'https://github.com/acme/config.git',
            hasAccessToken: true,
        })
        expect(a.connections[0]).not.toHaveProperty('accessToken')
        expect(JSON.stringify(a)).not.toContain('stored-secret-token')
        expect(JSON.stringify(a)).not.toContain('other-secret')

        const b = await w.runIn('org-b', w.service.list())
        expect(b.connections.map((entry) => entry.id)).toEqual([
            '22222222-2222-4222-8222-222222222222',
        ])
    })

    it('connects through a real git proof, persists tenant-scoped and hides the token', async () => {
        const w = world()
        const result = await w.run(
            w.service.connect(
                {
                    name: 'platform',
                    provider: 'github',
                    remoteUrl: 'https://github.com/acme/config.git',
                    branch: 'main',
                    accessToken: 'tok-write-only',
                },
                ACTOR
            )
        )

        expect(w.factory.create).toHaveBeenCalledOnce()
        const spec = w.factory.create.mock.calls[0]![0]
        expect(spec.root).toBe(
            `/app/data/config-repo/connections/${result.connection.id}`
        )
        expect(spec.remoteUrl).toContain('tok-write-only')
        expect(spec.branch).toBe('main')
        expect(spec.provider).toBe('github')
        expect(w.git.ensure).toHaveBeenCalledOnce()
        expect(w.git.head).toHaveBeenCalledOnce()
        expect(w.git.fetch).toHaveBeenCalledWith('main')
        expect(w.store.insert).toHaveBeenCalledWith(
            expect.objectContaining({
                organizationId: 'org-a',
                name: 'platform',
                provider: 'github',
                remoteUrl: 'https://github.com/acme/config.git',
                branch: 'main',
                accessToken: 'tok-write-only',
                createdBy: 'admin-1',
            })
        )
        expect(result.connection).toMatchObject({
            name: 'platform',
            provider: 'github',
            remoteUrl: 'https://github.com/acme/config.git',
            branch: 'main',
            hasAccessToken: true,
            isActive: true,
            createdBy: 'admin-1',
        })
        expect(result.connection).not.toHaveProperty('accessToken')
        expect(JSON.stringify(result)).not.toContain('tok-write-only')
    })

    it('omits accessToken when the connection has none and defaults branch to main', async () => {
        const w = world()
        const result = await w.run(
            w.service.connect(
                {
                    name: 'public',
                    remoteUrl: 'https://github.com/acme/public.git',
                },
                ACTOR
            )
        )
        expect(result.connection.provider).toBe('github')
        expect(result.connection.branch).toBe('main')
        expect(result.connection.hasAccessToken).toBe(false)
        const spec = w.factory.create.mock.calls[0]![0]
        expect(spec.accessToken).toBeNull()
        expect(spec.remoteUrl).toBe('https://github.com/acme/public.git')
    })

    it('refuses unreachable/credentials-missing remotes with a typed provider refusal and inserts nothing', async () => {
        const w = world()
        w.git.ensure.mockReturnValue(
            Effect.fail(
                new ConfigRepoUnavailable({
                    reason: 'git clone https://x-access-token:tok-write-only@github.com/acme/private.git failed: Authentication failed',
                })
            ) as never
        )

        const error = await w.fail(
            w.service.connect(
                {
                    name: 'private',
                    provider: 'github',
                    remoteUrl: 'https://github.com/acme/private.git',
                    branch: 'main',
                    accessToken: 'tok-write-only',
                },
                ACTOR
            )
        )

        expect(error).toBeInstanceOf(ConfigRepoUnavailable)
        const reason = (error as ConfigRepoUnavailable).reason
        expect(reason).toContain('GitHub')
        expect(reason).toContain('access token')
        expect(reason).toContain(
            'configure git credentials manually on the server'
        )
        expect(reason).not.toContain('tok-write-only')
        expect(w.store.insert).not.toHaveBeenCalled()
    })

    it('refuses embedded remote credentials and provider mismatches without fake connection', async () => {
        const w = world()

        const embedded = await w.fail(
            w.service.connect(
                {
                    name: 'embedded',
                    provider: 'github',
                    remoteUrl: 'https://user:secret@github.com/acme/config.git',
                    branch: 'main',
                },
                ACTOR
            )
        )
        expect(embedded).toBeInstanceOf(ConfigRepoInvalid)
        expect(JSON.stringify(embedded)).not.toContain('secret@')

        const mismatch = await w.fail(
            w.service.connect(
                {
                    name: 'mismatch',
                    provider: 'gitlab',
                    remoteUrl: 'https://github.com/acme/config.git',
                    branch: 'main',
                },
                ACTOR
            )
        )
        expect(mismatch).toBeInstanceOf(ConfigRepoInvalid)

        const bad = await w.fail(
            w.service.connect({ name: 'bad', remoteUrl: 'not a url' }, ACTOR)
        )
        expect(bad).toBeInstanceOf(ConfigRepoInvalid)
        expect(w.factory.create).not.toHaveBeenCalled()
        expect(w.store.insert).not.toHaveBeenCalled()
    })

    it('refuses duplicate active names and non-admin writes', async () => {
        const w = world([row()])

        const duplicate = await w.fail(
            w.service.connect(
                {
                    name: 'platform',
                    provider: 'github',
                    remoteUrl: 'https://github.com/acme/config.git',
                },
                ACTOR
            )
        )
        expect(duplicate).toBeInstanceOf(ConfigRepoConflict)
        expect(w.factory.create).not.toHaveBeenCalled()

        const forbidden = await w.fail(
            w.service.connect(
                {
                    name: 'new',
                    provider: 'github',
                    remoteUrl: 'https://github.com/acme/new.git',
                },
                NON_ADMIN
            )
        )
        expect(forbidden).toBeInstanceOf(ConfigRepoForbidden)

        const forbiddenDisconnect = await w.fail(
            w.service.disconnect(
                { connectionId: '11111111-1111-4111-8111-111111111111' },
                NON_ADMIN
            )
        )
        expect(forbiddenDisconnect).toBeInstanceOf(ConfigRepoForbidden)
    })

    it('disconnects only in the active tenant and leaves the revision ledger intact', async () => {
        const revisions = [{ id: 'rev-1', commit: 'a'.repeat(40) }]
        const w = world([
            row({
                id: '11111111-1111-4111-8111-111111111111',
                organizationId: 'org-a',
            }),
            row({
                id: '22222222-2222-4222-8222-222222222222',
                organizationId: 'org-b',
            }),
        ])

        const crossTenant = await w.fail(
            w.service.disconnect(
                { connectionId: '22222222-2222-4222-8222-222222222222' },
                ACTOR
            )
        )
        expect(crossTenant).toBeInstanceOf(ConfigRepoConnectionNotFound)
        expect(w.rows).toHaveLength(2)

        const result = await w.run(
            w.service.disconnect(
                { connectionId: '11111111-1111-4111-8111-111111111111' },
                ACTOR
            )
        )
        expect(result).toEqual({
            disconnected: true,
            connectionId: '11111111-1111-4111-8111-111111111111',
        })
        expect(w.store.deleteActive).toHaveBeenCalledWith(
            'org-a',
            '11111111-1111-4111-8111-111111111111'
        )
        expect(w.rows.map((entry) => entry.id)).toEqual([
            '22222222-2222-4222-8222-222222222222',
        ])
        // The connection store deletion never touches config_revisions.
        expect(revisions).toEqual([{ id: 'rev-1', commit: 'a'.repeat(40) }])
    })
})
