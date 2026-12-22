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

import { SecretsProviders } from './secrets-provider.service'
import { SecretsProvidersController } from './secrets-providers.controller'

const SECRET_ID = '11111111-1111-4111-8111-111111111111'
const REVEALED = {
    id: SECRET_ID,
    key: 'DATABASE_PASSWORD',
    kind: 'secret' as const,
    version: 1,
    value: 'revealed-secret-value',
    revealedAt: '2026-12-16T10:00:00.000Z',
}

function makeWorld(
    role: string | null,
    options: { readonly permissions?: readonly string[] } = {}
) {
    const providers = {
        revealPlatformSecret: vi.fn(() => Effect.succeed(REVEALED)),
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
        request: new Request('http://svc-runtime.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(
            Context.add(SecretsProviders, providers as never),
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

describe('runtime secrets providers reveal authorization', () => {
    it('requires platform.secret:reveal and the admin role gate before revealing', async () => {
        const anonymous = makeWorld(null)
        await expect(
            call(
                controller.revealPlatformSecret(),
                { params: { secretId: SECRET_ID } },
                { context: anonymous.context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(anonymous.providers.revealPlatformSecret).not.toHaveBeenCalled()

        const operator = makeWorld('operator')
        await expect(
            call(
                controller.revealPlatformSecret(),
                { params: { secretId: SECRET_ID } },
                { context: operator.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(operator.providers.revealPlatformSecret).not.toHaveBeenCalled()

        const admin = makeWorld('admin')
        await expect(
            call(
                controller.revealPlatformSecret(),
                { params: { secretId: SECRET_ID } },
                { context: admin.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(admin.providers.revealPlatformSecret).not.toHaveBeenCalled()

        const permittedAdmin = makeWorld('admin', {
            permissions: ['platform.secret:reveal'],
        })
        await expect(
            call(
                controller.revealPlatformSecret(),
                { params: { secretId: SECRET_ID } },
                { context: permittedAdmin.context }
            )
        ).resolves.toEqual(REVEALED)
        expect(
            permittedAdmin.providers.revealPlatformSecret
        ).toHaveBeenCalledTimes(1)
        expect(
            permittedAdmin.providers.revealPlatformSecret
        ).toHaveBeenCalledWith(SECRET_ID, 'user-1', expect.any(Date))
        expect(
            JSON.stringify(
                permittedAdmin.providers.revealPlatformSecret.mock.calls
            )
        ).not.toContain('revealed-secret-value')

        const superAdmin = makeWorld('superAdmin')
        await expect(
            call(
                controller.revealPlatformSecret(),
                { params: { secretId: SECRET_ID } },
                { context: superAdmin.context }
            )
        ).resolves.toEqual(REVEALED)
        expect(superAdmin.providers.revealPlatformSecret).toHaveBeenCalledTimes(
            1
        )
        expect(
            JSON.stringify(superAdmin.providers.revealPlatformSecret.mock.calls)
        ).not.toContain('revealed-secret-value')
    })

    it('keeps metadata routes delegated without requiring platform.secret:reveal', async () => {
        const viewer = makeWorld('viewer')
        const list = vi.fn(() => Effect.succeed({ secrets: [], total: 0 }))
        const context = {
            ...viewer.context,
            'effect/context': viewer.context['effect/context'].pipe(
                Context.add(SecretsProviders, {
                    listPlatformSecrets: list,
                } as never)
            ),
        }
        await expect(
            call(
                controller.listPlatformSecrets(),
                { query: { limit: 50, offset: 0 } },
                { context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    })
})
