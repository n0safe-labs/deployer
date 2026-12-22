import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { RuntimeAppPlatformSecretBindingsService } from '../services/runtime-app-platform-secret-bindings.service'

import { RuntimeAppPlatformSecretBindingsController } from './runtime-app-platform-secret-bindings.controller'

const BINDING_ID = '66666666-6666-4666-8666-666666666666'
const SERVICE_ID = '33333333-3333-4333-8333-333333333333'
const GRANT_ID = '55555555-5555-4555-8555-555555555555'
const SECRET_ID = '44444444-4444-4444-8444-444444444444'

const BINDING = {
    id: BINDING_ID,
    organizationId: 'org-1',
    projectId: null,
    environmentId: null,
    environment: null,
    serviceId: SERVICE_ID,
    deploymentId: null,
    workloadId: null,
    grantId: GRANT_ID,
    platformSecretId: SECRET_ID,
    platformSecretKey: 'DATABASE_URL',
    versionMode: 'pinned' as const,
    pinnedVersion: 2,
    status: 'active' as const,
    expiresAt: null,
    rotatedAt: null,
    revision: 1,
    createdBy: 'user-1',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
}

function makeWorld(role: string | null) {
    const bindings = {
        list: vi.fn(() =>
            Effect.succeed({
                bindings: [BINDING],
                nextCursor: null,
                generatedAt: '2026-12-16T00:00:00.000Z',
            })
        ),
        get: vi.fn(() => Effect.succeed(BINDING)),
        create: vi.fn(() => Effect.succeed(BINDING)),
        revoke: vi.fn(() =>
            Effect.succeed({
                ...BINDING,
                status: 'revoked' as const,
                revision: 2,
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
    const context = {
        request: new Request(
            'http://bff.test/runtime-app/platform-secret-bindings'
        ),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(
            Context.add(
                RuntimeAppPlatformSecretBindingsService,
                bindings as never
            )
        ),
    }
    return { bindings, context }
}

const createBody = {
    projectId: null,
    environmentId: null,
    serviceId: SERVICE_ID,
    deploymentId: null,
    workloadId: null,
    grantId: GRANT_ID,
    platformSecretId: SECRET_ID,
    versionMode: 'pinned' as const,
    pinnedVersion: 2,
}

const controller = new RuntimeAppPlatformSecretBindingsController()

describe('RuntimeAppPlatformSecretBindingsController authorization', () => {
    it('refuses anonymous 401 and non-admin 403 without calling the service', async () => {
        const anonymous = makeWorld(null)
        await expect(
            call(
                controller.list(),
                { query: {} },
                { context: anonymous.context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            call(
                controller.get(),
                { params: { bindingId: BINDING_ID } },
                { context: anonymous.context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            call(controller.create(), createBody, {
                context: anonymous.context,
            })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            call(
                controller.revoke(),
                { params: { bindingId: BINDING_ID }, body: {} },
                { context: anonymous.context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(anonymous.bindings.list).not.toHaveBeenCalled()
        expect(anonymous.bindings.create).not.toHaveBeenCalled()

        const user = makeWorld('user')
        await expect(
            call(controller.list(), { query: {} }, { context: user.context })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(controller.create(), createBody, { context: user.context })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(user.bindings.list).not.toHaveBeenCalled()
        expect(user.bindings.create).not.toHaveBeenCalled()
    })

    it('lets admins list, get, create and revoke forwarding the actor id', async () => {
        for (const role of ['admin', 'superAdmin'] as const) {
            const admin = makeWorld(role)
            await expect(
                call(
                    controller.list(),
                    { query: { limit: 20 } },
                    { context: admin.context }
                )
            ).resolves.toMatchObject({ bindings: [BINDING] })
            expect(admin.bindings.list).toHaveBeenCalledWith({ limit: 20 })

            await expect(
                call(
                    controller.get(),
                    { params: { bindingId: BINDING_ID } },
                    { context: admin.context }
                )
            ).resolves.toEqual(BINDING)
            expect(admin.bindings.get).toHaveBeenCalledWith(BINDING_ID)

            await expect(
                call(controller.create(), createBody, {
                    context: admin.context,
                })
            ).resolves.toEqual(BINDING)
            expect(admin.bindings.create).toHaveBeenCalledWith(
                'user-1',
                expect.objectContaining({
                    serviceId: SERVICE_ID,
                    grantId: GRANT_ID,
                    platformSecretId: SECRET_ID,
                    versionMode: 'pinned',
                    pinnedVersion: 2,
                })
            )

            await expect(
                call(
                    controller.revoke(),
                    {
                        params: { bindingId: BINDING_ID },
                        body: { reason: 'compromised' },
                    },
                    { context: admin.context }
                )
            ).resolves.toMatchObject({ status: 'revoked', revision: 2 })
            expect(admin.bindings.revoke).toHaveBeenCalledWith(
                'user-1',
                BINDING_ID,
                { reason: 'compromised' }
            )
        }
    })
})
