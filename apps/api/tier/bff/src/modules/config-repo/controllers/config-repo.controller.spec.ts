import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { ConfigRepoService } from '../services/config-repo.service'

import { ConfigRepoController } from './config-repo.controller'

const STATUS = {
    head: null,
    remoteUrl: null,
    branch: 'main',
    dirty: false,
    policy: {
        trustedSigners: [],
        trustedAuthors: [],
        allowUntrusted: false,
    },
    revisionCount: 0,
}

const APPLY_RESULT = {
    commit: 'a'.repeat(40),
    planHash: 'p',
    revisionId: null,
    applied: true,
    projects: [],
    appliedAt: '2026-12-16T10:00:00.000Z',
}

const CONNECTION = {
    id: '11111111-1111-4111-8111-111111111111',
    organizationId: 'org-a',
    name: 'platform',
    provider: 'github',
    remoteUrl: 'https://github.com/acme/config.git',
    branch: 'main',
    hasAccessToken: true,
    isActive: true,
    createdBy: 'user-1',
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T10:00:00.000Z',
}

function makeWorld(role: string | null) {
    const configRepo = {
        connections: vi.fn(() => Effect.succeed({ connections: [] })),
        connect: vi.fn(() => Effect.succeed({ connection: CONNECTION })),
        disconnect: vi.fn(() =>
            Effect.succeed({ disconnected: true, connectionId: 'c1' })
        ),
        status: vi.fn(() => Effect.succeed(STATUS)),
        drift: vi.fn(() => Effect.succeed({ drifted: true })),
        plan: vi.fn(() => Effect.succeed({ planHash: 'hash' })),
        apply: vi.fn(() => Effect.succeed(APPLY_RESULT)),
        rollback: vi.fn(() => Effect.succeed({ rolledBackTo: 'a' })),
        history: vi.fn(() => Effect.succeed({ revisions: [] })),
        managed: vi.fn(() => Effect.succeed({ resources: [] })),
        sync: vi.fn(() => Effect.succeed({ updated: false })),
        publishPreview: vi.fn(() =>
            Effect.succeed({ previewHash: 'hash', canPublish: true })
        ),
        publish: vi.fn(() => Effect.succeed({ pushed: true })),
    }
    const session: UserSession | null =
        role === null
            ? null
            : ({
                  session: { id: 'session-1' },
                  user: {
                      id: 'user-1',
                      role,
                      name: 'Ada Lovelace',
                      email: 'ada@example.test',
                  },
              } as unknown as UserSession)
    const context = {
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(Context.add(ConfigRepoService, configRepo as never)),
    }
    return { configRepo, context }
}

const controller = new ConfigRepoController()

describe('config repo BFF controller access', () => {
    it('allows an authenticated read without the operator role', async () => {
        const { configRepo, context } = makeWorld('viewer')
        await expect(
            call(controller.status(), {}, { context })
        ).resolves.toEqual(STATUS)
        expect(configRepo.status).toHaveBeenCalledOnce()
    })

    it('refuses anonymous callers with 401', async () => {
        const { configRepo, context } = makeWorld(null)
        await expect(
            call(controller.status(), {}, { context })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(configRepo.status).not.toHaveBeenCalled()
    })

    it('refuses non-admin roles on every write', async () => {
        for (const role of ['operator', 'user', 'viewer']) {
            const { configRepo, context } = makeWorld(role)
            await expect(
                call(
                    controller.apply(),
                    { commit: 'a'.repeat(40), planHash: 'p' },
                    { context }
                )
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            await expect(
                call(
                    controller.connect(),
                    {
                        name: 'platform',
                        remoteUrl: 'https://github.com/acme/config.git',
                        branch: 'main',
                    },
                    { context }
                )
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            await expect(
                call(
                    controller.disconnect(),
                    { connectionId: '11111111-1111-4111-8111-111111111111' },
                    { context }
                )
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            await expect(
                call(controller.sync(), {}, { context })
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            await expect(
                call(
                    controller.publish(),
                    {
                        files: [
                            {
                                path: 'projects/acme/project.yaml',
                                content: 'kind: Project',
                            },
                        ],
                        mode: 'push',
                        message: 'Update config',
                        previewHash: 'p',
                    },
                    { context }
                )
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            expect(configRepo.apply).not.toHaveBeenCalled()
            expect(configRepo.connect).not.toHaveBeenCalled()
            expect(configRepo.disconnect).not.toHaveBeenCalled()
            expect(configRepo.sync).not.toHaveBeenCalled()
            expect(configRepo.publish).not.toHaveBeenCalled()
        }
    })

    it('allows superAdmin/admin writes and forwards the exact input', async () => {
        for (const role of ['superAdmin', 'admin']) {
            const { configRepo, context } = makeWorld(role)
            const input = {
                commit: 'a'.repeat(40),
                planHash: 'plan-hash',
            }
            await expect(
                call(controller.apply(), input, { context })
            ).resolves.toEqual(APPLY_RESULT)
            expect(configRepo.apply).toHaveBeenCalledWith(input)

            const connectInput = {
                name: 'platform',
                provider: 'github' as const,
                remoteUrl: 'https://github.com/acme/config.git',
                branch: 'main',
                accessToken: 'tok',
            }
            await call(controller.connect(), connectInput, { context })
            expect(configRepo.connect).toHaveBeenCalledWith(connectInput)
        }
    })

    it('propagates typed project errors unchanged (never fakes a clean drift)', async () => {
        const conflict = {
            _tag: 'ConfigRepoConflict',
            reason: 'the plan changed; re-plan',
        }
        const { configRepo, context } = makeWorld('admin')
        configRepo.drift.mockReturnValue(Effect.fail(conflict) as never)

        const failure = await call(controller.drift(), {}, { context }).catch(
            (error: unknown) => error
        )
        expect(failure).toBe(conflict)
    })

    it('propagates a connection-not-found cross-tenant refusal unchanged', async () => {
        const missing = {
            _tag: 'ConfigRepoConnectionNotFound',
            reason: 'does not exist in this organization',
        }
        const { configRepo, context } = makeWorld('admin')
        configRepo.disconnect.mockReturnValue(Effect.fail(missing) as never)

        const failure = await call(
            controller.disconnect(),
            { connectionId: '22222222-2222-4222-8222-222222222222' },
            { context }
        ).catch((error: unknown) => error)
        expect(failure).toBe(missing)
        expect(configRepo.disconnect).toHaveBeenCalledWith({
            connectionId: '22222222-2222-4222-8222-222222222222',
        })
    })
})

describe('config repo BFF controller declarations', () => {
    const source = readFileSync(
        fileURLToPath(new URL('./config-repo.controller.ts', import.meta.url)),
        'utf8'
    )

    it('declares auth + exactly one access middleware per procedure, with the operator gate on writes', () => {
        expect(source.match(/\.use\(requireAuth\(\)\)/g)).toHaveLength(13)
        expect(source.match(/\.use\(accessDelegated\(/g)).toHaveLength(13)
        expect(source.match(/\.use\(requirePlatformRole\(/g)).toHaveLength(6)
        expect(source).toContain(
            "CONFIG_REPO_WRITE_ROLES = ['superAdmin', 'admin'] as const"
        )
        expect(source.match(/@Implement\(/g)).toHaveLength(13)
    })
})
