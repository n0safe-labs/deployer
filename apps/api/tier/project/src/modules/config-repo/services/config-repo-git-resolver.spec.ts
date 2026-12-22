import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { ConfigRepoConnectionRow } from '@deployer/schema/global/project/config-repo-connection'
import { ApiEnvironment } from '@deployer/shared/config/env/env.module'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ConfigRepoStore } from '../repositories/config-revision.repository'

import { ConfigRepoGit } from './config-repo-git'
import { ConfigRepoGitResolver } from './config-repo-git-resolver'
import { ConfigRepoService } from './config-repo.service'

const SHA = 'a'.repeat(40)
const CONNECTION_ID = '11111111-1111-4111-8111-111111111111'

function fakeGit(spec: {
    readonly root: string
    readonly remoteUrl: string | null
    readonly branch: string
}) {
    return {
        root: spec.root,
        remoteUrl: spec.remoteUrl,
        branch: spec.branch,
        ensure: vi.fn(() => Effect.void),
        head: vi.fn(() => Effect.succeed(SHA)),
        commitInfo: vi.fn(() =>
            Effect.succeed({
                sha: SHA,
                parents: [],
                authorName: 'Ada',
                authorEmail: 'ada@example.test',
                authoredAt: '2026-12-16T09:00:00.000Z',
                subject: 'config',
                signatureStatus: 'N',
                signerFingerprint: '',
            })
        ),
        isDirty: vi.fn(() => Effect.succeed(false)),
        currentBranch: vi.fn(() => Effect.succeed(spec.branch)),
    }
}

function world(active: ConfigRepoConnectionRow | null) {
    const store = {
        findActiveByOrganization: vi.fn((organizationId: string) =>
            Effect.succeed(
                active !== null && active.organizationId === organizationId
                    ? active
                    : null
            )
        ),
    }
    const env = {
        get: (key: string) => {
            if (key === 'CONFIG_REPO_PATH') return '/app/data/config-repo'
            if (key === 'CONFIG_REPO_REMOTE_URL')
                return 'https://github.com/env/config.git'
            if (key === 'CONFIG_REPO_BRANCH') return 'release'
            if (key === 'CONFIG_REPO_ALLOW_UNTRUSTED') return false
            return ''
        },
    }
    const factory = {
        create: vi.fn((spec) => fakeGit(spec) as never),
    }
    const fallbackGit = fakeGit({
        root: '/app/data/config-repo',
        remoteUrl: 'https://github.com/env/config.git',
        branch: 'release',
    })
    const resolver = new ConfigRepoGitResolver.live(
        env as never,
        store as never,
        { db: {} } as never,
        factory
    )
    const revisions = {
        revisionCount: vi.fn(() => Effect.succeed(2)),
    }
    return { store, env, factory, resolver, revisions, fallbackGit }
}

describe('ConfigRepoGitResolver', () => {
    it('selects the active tenant connection, authenticates git in memory and scopes by tenant', async () => {
        const active: ConfigRepoConnectionRow = {
            id: CONNECTION_ID,
            organizationId: 'org-a',
            name: 'platform',
            provider: 'github',
            remoteUrl: 'https://github.com/acme/config.git',
            branch: 'release-2',
            accessToken: 'tok-secret',
            isActive: true,
            createdBy: 'admin-1',
            createdAt: new Date('2026-12-16T10:00:00.000Z'),
            updatedAt: new Date('2026-12-16T10:00:00.000Z'),
        }
        const w = world(active)
        const result = await runWithTenant('org-a', () =>
            Effect.runPromise(
                w.resolver
                    .describe()
                    .pipe(
                        Effect.provideService(
                            ConfigRepoGitResolver,
                            w.resolver as never
                        )
                    )
            )
        )
        expect(result.connectionId).toBe(CONNECTION_ID)
        expect(result.provider).toBe('github')
        expect(result.source).toBe('connection')
        const spec = w.factory.create.mock.calls[0]![0] as {
            root: string
            remoteUrl: string
            branch: string
            accessToken: string
            provider: string
            connectionId: string
        }
        expect(spec.root).toBe(
            `/app/data/config-repo/connections/${CONNECTION_ID}`
        )
        expect(spec.remoteUrl).toContain('x-access-token:tok-secret@github.com')
        expect(spec.branch).toBe('release-2')
        expect(spec.accessToken).toBe('tok-secret')
        expect(spec.provider).toBe('github')
        expect(w.store.findActiveByOrganization).toHaveBeenCalledWith('org-a')

        // Another tenant with no row falls back to the environment repository.
        const fallback = await runWithTenant('org-b', () =>
            Effect.runPromise(
                w.resolver
                    .describe()
                    .pipe(
                        Effect.provideService(
                            ConfigRepoGitResolver,
                            w.resolver as never
                        )
                    )
            )
        )
        expect(fallback.source).toBe('environment')
        expect(fallback.connectionId).toBeNull()
        expect(fallback.git.root).toBe('/app/data/config-repo')
        expect(fallback.git.remoteUrl).toBe('https://github.com/env/config.git')
        expect(fallback.git.branch).toBe('release')
    })

    it('uses the environment fallback when no active connection row exists', async () => {
        const w = world(null)
        const result = await Effect.runPromise(w.resolver.describe())
        expect(result.source).toBe('environment')
        expect(result.connectionId).toBeNull()
        expect(w.factory.create).toHaveBeenCalledWith({
            root: '/app/data/config-repo',
            remoteUrl: 'https://github.com/env/config.git',
            branch: 'release',
        })
    })
})

describe('ConfigRepoService with resolver', () => {
    it('reads status from the active connection and redacts credentials from remoteUrl', async () => {
        const active: ConfigRepoConnectionRow = {
            id: CONNECTION_ID,
            organizationId: 'org-a',
            name: 'platform',
            provider: 'github',
            remoteUrl: 'https://github.com/acme/config.git',
            branch: 'main',
            accessToken: 'tok-secret',
            isActive: true,
            createdBy: 'admin-1',
            createdAt: new Date('2026-12-16T10:00:00.000Z'),
            updatedAt: new Date('2026-12-16T10:00:00.000Z'),
        }
        const w = world(active)
        const status = await runWithTenant('org-a', () =>
            Effect.runPromise(
                ConfigRepoService.live.status().pipe(
                    Effect.provideService(
                        ConfigRepoGitResolver,
                        w.resolver as never
                    ),
                    Effect.provideService(
                        ConfigRepoStore,
                        w.revisions as never
                    ),
                    Effect.provideService(ApiEnvironment, w.env as never),
                    Effect.provideService(
                        ConfigRepoGit,
                        w.fallbackGit as never
                    ),
                    Effect.provideService(DatabasePort, {
                        db: {} as never,
                    })
                )
            )
        )
        expect(status.remoteUrl).toBe('https://github.com/acme/config.git')
        expect(JSON.stringify(status)).not.toContain('tok-secret')
        expect(w.factory.create).toHaveBeenCalledOnce()
    })

    it('falls back to env config after disconnect (no active row)', async () => {
        const w = world(null)
        const status = await runWithTenant('org-a', () =>
            Effect.runPromise(
                ConfigRepoService.live.status().pipe(
                    Effect.provideService(
                        ConfigRepoGitResolver,
                        w.resolver as never
                    ),
                    Effect.provideService(
                        ConfigRepoStore,
                        w.revisions as never
                    ),
                    Effect.provideService(ApiEnvironment, w.env as never),
                    Effect.provideService(
                        ConfigRepoGit,
                        w.fallbackGit as never
                    ),
                    Effect.provideService(DatabasePort, {
                        db: {} as never,
                    })
                )
            )
        )
        expect(status.remoteUrl).toBe('https://github.com/env/config.git')
        expect(w.factory.create).toHaveBeenCalledWith({
            root: '/app/data/config-repo',
            remoteUrl: 'https://github.com/env/config.git',
            branch: 'release',
        })
    })
})
