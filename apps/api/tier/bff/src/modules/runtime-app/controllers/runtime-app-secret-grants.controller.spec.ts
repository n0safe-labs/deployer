import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { RuntimeAppSecretGrantsService } from '../services/runtime-app-secret-grants.service'

import { RuntimeAppSecretGrantsController } from './runtime-app-secret-grants.controller'

const GRANT_ID = '55555555-5555-4555-8555-555555555555'
const PROJECT = '33333333-3333-4333-8333-333333333333'
const SERVICE = '11111111-1111-4111-8111-111111111111'

const GRANT = {
    id: GRANT_ID,
    organizationId: 'org-1',
    projectId: PROJECT,
    environmentId: null,
    serviceId: SERVICE,
    deploymentId: null,
    secretRef: 'app-secret:API_KEY',
    pathPrefix: null,
    allowRead: true,
    allowRotate: true,
    allowWrite: true,
    stepUpRequired: false,
    rotationIntervalSeconds: 3600,
    expiresAt: null,
    revokedAt: null,
    revision: 1,
    createdBy: 'user-1',
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
}

const CREATE_BODY = {
    projectId: PROJECT,
    environmentId: null,
    serviceId: SERVICE,
    deploymentId: null,
    secretRef: 'app-secret:API_KEY',
    pathPrefix: null,
    allowRead: true,
    allowRotate: true,
    allowWrite: true,
    stepUpRequired: false,
    rotationIntervalSeconds: 3600,
    expiresAt: null,
}

function makeWorld(role: string | null) {
    const grants = {
        list: vi.fn(() =>
            Effect.succeed({ grants: [GRANT], nextCursor: null })
        ),
        get: vi.fn(() => Effect.succeed(GRANT)),
        create: vi.fn(() => Effect.succeed(GRANT)),
        update: vi.fn(() =>
            Effect.succeed({ ...GRANT, revision: 2, allowWrite: false })
        ),
        revoke: vi.fn(() =>
            Effect.succeed({
                ...GRANT,
                revision: 2,
                revokedAt: '2026-12-16T01:00:00.000Z',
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
        request: new Request('http://bff.test/rpc'),
        auth: new AuthUtilsEmpty(),
        'effect/context': Context.make(SessionResolver, {
            resolve: () => Effect.succeed(session),
        }).pipe(Context.add(RuntimeAppSecretGrantsService, grants as never)),
    }
    return { grants, context }
}

const controller = new RuntimeAppSecretGrantsController()

describe('RuntimeAppSecretGrantsController authorization', () => {
    it('refuses anonymous 401 and non-admin 403 on every procedure', async () => {
        const anonymous = makeWorld(null)
        await expect(
            call(
                controller.list(),
                { query: { limit: 50 } },
                { context: anonymous.context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            call(
                controller.get(),
                { params: { grantId: GRANT_ID } },
                { context: anonymous.context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            call(controller.create(), CREATE_BODY, {
                context: anonymous.context,
            })
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            call(
                controller.update(),
                {
                    params: { grantId: GRANT_ID },
                    body: { allowWrite: false, revision: 1 },
                },
                { context: anonymous.context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        await expect(
            call(
                controller.revoke(),
                {
                    params: { grantId: GRANT_ID },
                    body: { revision: 1, reason: null },
                },
                { context: anonymous.context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(anonymous.grants.list).not.toHaveBeenCalled()
        expect(anonymous.grants.create).not.toHaveBeenCalled()

        const user = makeWorld('user')
        await expect(
            call(
                controller.list(),
                { query: { limit: 50 } },
                { context: user.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                controller.get(),
                { params: { grantId: GRANT_ID } },
                { context: user.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(controller.create(), CREATE_BODY, { context: user.context })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                controller.update(),
                {
                    params: { grantId: GRANT_ID },
                    body: { allowWrite: false, revision: 1 },
                },
                { context: user.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                controller.revoke(),
                {
                    params: { grantId: GRANT_ID },
                    body: { revision: 1, reason: null },
                },
                { context: user.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(user.grants.list).not.toHaveBeenCalled()
        expect(user.grants.create).not.toHaveBeenCalled()
        expect(user.grants.update).not.toHaveBeenCalled()
        expect(user.grants.revoke).not.toHaveBeenCalled()
    })

    it('lets admins list, get, create, update and revoke with actor id', async () => {
        const admin = makeWorld('admin')
        await expect(
            call(
                controller.list(),
                { query: { limit: 50 } },
                { context: admin.context }
            )
        ).resolves.toEqual({ grants: [GRANT], nextCursor: null })
        await expect(
            call(
                controller.get(),
                { params: { grantId: GRANT_ID } },
                { context: admin.context }
            )
        ).resolves.toEqual(GRANT)
        await expect(
            call(controller.create(), CREATE_BODY, { context: admin.context })
        ).resolves.toEqual(GRANT)
        expect(admin.grants.create).toHaveBeenCalledWith(
            'user-1',
            expect.objectContaining({
                secretRef: 'app-secret:API_KEY',
                allowWrite: true,
            })
        )
        await expect(
            call(
                controller.update(),
                {
                    params: { grantId: GRANT_ID },
                    body: { allowWrite: false, revision: 1 },
                },
                { context: admin.context }
            )
        ).resolves.toMatchObject({ revision: 2, allowWrite: false })
        expect(admin.grants.update).toHaveBeenCalledWith(
            'user-1',
            GRANT_ID,
            expect.objectContaining({ allowWrite: false, revision: 1 })
        )
        await expect(
            call(
                controller.revoke(),
                {
                    params: { grantId: GRANT_ID },
                    body: { revision: 1, reason: null },
                },
                { context: admin.context }
            )
        ).resolves.toMatchObject({ revokedAt: '2026-12-16T01:00:00.000Z' })
        expect(admin.grants.revoke).toHaveBeenCalledWith('user-1', GRANT_ID, {
            revision: 1,
            reason: null,
        })
    })
})
