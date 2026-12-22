import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { capabilitiesOfRole } from '@deployer/auth/authz'
import { AccessPolicy } from '@deployer/nest-effect'
import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { SecretsProvidersService } from '../services/secrets-providers.service'

import { SecretsProvidersController } from './secrets-providers.controller'

const VIEW = {
    type: 'vault' as const,
    configured: false,
    enabled: false,
    name: '',
    address: '',
    namespace: null,
    mount: 'secret',
    authMethod: 'token' as const,
    roleId: null,
    hasToken: false,
    hasRoleSecretId: false,
    hasCaCertificate: false,
    insecure: false,
    configError: null,
    updatedAt: null,
    updatedBy: null,
}

const HEALTH = {
    provider: 'vault' as const,
    configured: true,
    enabled: true,
    ok: true,
    message: 'Connected',
    version: null,
    latencyMs: 5,
    checkedAt: '2026-12-08T10:00:00.000Z',
}

const BODY = {
    type: 'vault' as const,
    enabled: true,
    name: 'vault',
    address: 'https://vault.test',
    mount: 'secret',
    authMethod: 'token' as const,
}

function makeWorld(
    role: string | null,
    options: { readonly permissions?: readonly string[] } = {}
) {
    const providers = {
        list: vi.fn(() => Effect.succeed({ providers: [VIEW] })),
        get: vi.fn(() => Effect.succeed(VIEW)),
        upsert: vi.fn(() => Effect.succeed(VIEW)),
        remove: vi.fn(() =>
            Effect.succeed({ provider: 'vault', deleted: true })
        ),
        test: vi.fn(() => Effect.succeed(HEALTH)),
        status: vi.fn(() => Effect.succeed(HEALTH)),
        keys: vi.fn(() =>
            Effect.succeed({
                provider: 'vault',
                path: '/prod',
                keys: ['A'],
                fetchedAt: '2026-12-08T10:00:00.000Z',
            })
        ),
        rotate: vi.fn(() => Effect.succeed(VIEW)),
        listPlatformSecrets: vi.fn(() =>
            Effect.succeed({ secrets: [], total: 0 })
        ),
        createPlatformSecret: vi.fn(() => Effect.succeed({ id: 'secret-1' })),
        revealPlatformSecret: vi.fn(() =>
            Effect.succeed({
                id: '11111111-1111-4111-8111-111111111111',
                key: 'K',
                kind: 'secret',
                version: 1,
                value: 'v',
                revealedAt: '2026-12-09T12:00:00.000Z',
            })
        ),
    }
    const session: UserSession | null =
        role === null
            ? null
            : ({
                  session: { id: 'session-1' },
                  user: { id: 'user-1', role },
              } as unknown as UserSession)
    const permissions =
        options.permissions ?? (role === null ? [] : capabilitiesOfRole(role))
    const context = {
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(
            Context.add(SecretsProvidersService, providers as never),
            Context.add(AccessPolicy, {
                mode: 'enforce',
                store: {
                    capabilities: () =>
                        Promise.resolve({
                            permissions: [...permissions],
                            sources: ['spec'],
                        }),
                },
            } as never)
        ),
    }
    return { providers, context }
}

const controller = new SecretsProvidersController()

describe('secrets-provider controller access', () => {
    it('lets any authenticated role read the provider list and one provider', async () => {
        const { providers, context } = makeWorld('viewer')

        await expect(call(controller.list(), {}, { context })).resolves.toEqual(
            { providers: [VIEW] }
        )
        await expect(
            call(
                controller.get(),
                { params: { provider: 'vault' } },
                { context }
            )
        ).resolves.toEqual(VIEW)

        expect(providers.get).toHaveBeenCalledWith('vault')
    })

    it('lets an operator read status and key names', async () => {
        const { providers, context } = makeWorld('operator')

        await expect(
            call(
                controller.status(),
                { params: { provider: 'vault' } },
                { context }
            )
        ).resolves.toEqual(HEALTH)
        await expect(
            call(
                controller.keys(),
                { params: { provider: 'vault' }, body: { path: '/prod' } },
                { context }
            )
        ).resolves.toMatchObject({ keys: ['A'] })

        expect(providers.status).toHaveBeenCalledWith('vault')
        expect(providers.keys).toHaveBeenCalledWith('vault', { path: '/prod' })
    })

    it('refuses a viewer who tries to save, rotate, test or delete', async () => {
        const { providers, context } = makeWorld('viewer')

        await expect(
            call(
                controller.upsert(),
                { params: { provider: 'vault' }, body: BODY },
                { context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                controller.rotate(),
                { params: { provider: 'vault' }, body: { type: 'vault' } },
                { context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                controller.test(),
                { params: { provider: 'vault' } },
                { context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                controller.delete(),
                { params: { provider: 'vault' } },
                { context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })

        expect(providers.upsert).not.toHaveBeenCalled()
        expect(providers.rotate).not.toHaveBeenCalled()
        expect(providers.test).not.toHaveBeenCalled()
        expect(providers.remove).not.toHaveBeenCalled()
    })

    it('lets an operator write, test, rotate and delete', async () => {
        const { providers, context } = makeWorld('operator')

        await expect(
            call(
                controller.upsert(),
                { params: { provider: 'vault' }, body: BODY },
                { context }
            )
        ).resolves.toEqual(VIEW)
        await expect(
            call(
                controller.rotate(),
                {
                    params: { provider: 'vault' },
                    body: { type: 'vault', token: 'new' },
                },
                { context }
            )
        ).resolves.toEqual(VIEW)
        await expect(
            call(
                controller.test(),
                { params: { provider: 'vault' } },
                { context }
            )
        ).resolves.toEqual(HEALTH)
        await expect(
            call(
                controller.delete(),
                { params: { provider: 'vault' } },
                { context }
            )
        ).resolves.toEqual({ provider: 'vault', deleted: true })

        expect(providers.upsert.mock.calls[0]?.slice(0, 2)).toEqual([
            'vault',
            expect.objectContaining(BODY),
        ])
        expect(providers.rotate.mock.calls[0]?.slice(0, 2)).toEqual([
            'vault',
            { type: 'vault', token: 'new' },
        ])
    })

    it('refuses an anonymous caller with 401 before the service', async () => {
        const { providers, context } = makeWorld(null)
        await expect(
            call(controller.list(), {}, { context })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(providers.list).not.toHaveBeenCalled()
    })

    it('gates platform secret procedures by role and keeps reveal admin-only', async () => {
        const viewer = makeWorld('viewer')
        await expect(
            call(
                controller.listPlatformSecrets(),
                { query: { limit: 50, offset: 0 } },
                { context: viewer.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                controller.createPlatformSecret(),
                { key: 'K', kind: 'secret', value: 'v' },
                { context: viewer.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })

        const operator = makeWorld('operator')
        await expect(
            call(
                controller.listPlatformSecrets(),
                { query: { limit: 50, offset: 0 } },
                { context: operator.context }
            )
        ).resolves.toEqual({ secrets: [], total: 0 })
        await expect(
            call(
                controller.revealPlatformSecret(),
                {
                    params: {
                        secretId: '11111111-1111-4111-8111-111111111111',
                    },
                },
                { context: operator.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(operator.providers.revealPlatformSecret).not.toHaveBeenCalled()
    })

    it('requires platform.secret:reveal besides the admin role gate on reveal', async () => {
        const secretId = '11111111-1111-4111-8111-111111111111'
        const admin = makeWorld('admin')
        await expect(
            call(
                new SecretsProvidersController().revealPlatformSecret(),
                { params: { secretId } },
                { context: admin.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(admin.providers.revealPlatformSecret).not.toHaveBeenCalled()

        const permittedAdmin = makeWorld('admin', {
            permissions: ['platform.secret:reveal'],
        })
        await expect(
            call(
                new SecretsProvidersController().revealPlatformSecret(),
                { params: { secretId } },
                { context: permittedAdmin.context }
            )
        ).resolves.toMatchObject({ value: 'v', key: 'K' })
        expect(
            permittedAdmin.providers.revealPlatformSecret
        ).toHaveBeenCalledWith(secretId)

        const permittedOperator = makeWorld('operator', {
            permissions: ['platform.secret:reveal'],
        })
        await expect(
            call(
                new SecretsProvidersController().revealPlatformSecret(),
                { params: { secretId } },
                { context: permittedOperator.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(
            permittedOperator.providers.revealPlatformSecret
        ).not.toHaveBeenCalled()

        const superAdmin = makeWorld('superAdmin')
        await expect(
            call(
                new SecretsProvidersController().revealPlatformSecret(),
                { params: { secretId } },
                { context: superAdmin.context }
            )
        ).resolves.toMatchObject({ value: 'v' })
        expect(
            JSON.stringify(superAdmin.providers.revealPlatformSecret.mock.calls)
        ).not.toContain('v')
    })
})
