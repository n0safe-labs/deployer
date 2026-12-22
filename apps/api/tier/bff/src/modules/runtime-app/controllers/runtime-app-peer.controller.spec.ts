import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { RuntimeAppPeerService } from '../services/runtime-app-peer.service'

import { RuntimeAppPeerController } from './runtime-app-peer.controller'

const SOURCE = '11111111-1111-4111-8111-111111111111'
const TARGET = '22222222-2222-4222-8222-222222222222'
const GRANT_ID = '55555555-5555-4555-8555-555555555555'

const GRANT = {
    id: GRANT_ID,
    organizationId: 'org-1',
    projectId: null,
    environmentId: null,
    sourceServiceId: SOURCE,
    targetServiceId: TARGET,
    allowedScopes: ['peer.read'],
    allowedAudiences: ['peer'],
    status: 'active' as const,
    enabled: true,
    expiresAt: null,
    createdBy: 'user-1',
    reason: null,
    revision: 1,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
}

const KEY = {
    id: '33333333-3333-4333-8333-333333333333',
    organizationId: 'org-1',
    grantId: GRANT_ID,
    sourceServiceId: SOURCE,
    targetServiceId: TARGET,
    keyId: 'pk_11111111-1111-4111-8111-111111111111',
    algorithm: 'hmac-sha256' as const,
    status: 'active' as const,
    generation: 2,
    notBefore: '2026-12-16T00:00:00.000Z',
    expiresAt: null,
    metadata: null,
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
}

function makeWorld(role: string | null) {
    const peer = {
        list: vi.fn(() => Effect.succeed({ grants: [GRANT] })),
        create: vi.fn(() => Effect.succeed(GRANT)),
        revoke: vi.fn(() =>
            Effect.succeed({
                ...GRANT,
                status: 'revoked' as const,
                revision: 2,
            })
        ),
        listKeys: vi.fn(() => Effect.succeed({ keys: [KEY] })),
        rotateKey: vi.fn(() => Effect.succeed(KEY)),
        retireKey: vi.fn(() => Effect.succeed({ ...KEY, status: 'retired' })),
        revokeKey: vi.fn(() => Effect.succeed({ ...KEY, status: 'revoked' })),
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
        }).pipe(Context.add(RuntimeAppPeerService, peer as never)),
    }
    return { peer, context }
}

const controller = new RuntimeAppPeerController()

describe('RuntimeAppPeerController authorization', () => {
    it('refuses anonymous 401 and non-admin 403 on list/create/revoke', async () => {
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
                controller.create(),
                {
                    projectId: null,
                    environmentId: null,
                    sourceServiceId: SOURCE,
                    targetServiceId: TARGET,
                    allowedScopes: ['peer.read'],
                    allowedAudiences: ['peer'],
                    enabled: true,
                    expiresAt: null,
                    reason: null,
                },
                { context: anonymous.context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(anonymous.peer.list).not.toHaveBeenCalled()
        expect(anonymous.peer.create).not.toHaveBeenCalled()

        const user = makeWorld('user')
        await expect(
            call(controller.list(), { query: {} }, { context: user.context })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                controller.create(),
                {
                    projectId: null,
                    environmentId: null,
                    sourceServiceId: SOURCE,
                    targetServiceId: TARGET,
                    allowedScopes: ['peer.read'],
                    allowedAudiences: ['peer'],
                    enabled: true,
                    expiresAt: null,
                    reason: null,
                },
                { context: user.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                controller.revoke(),
                {
                    params: { id: GRANT_ID },
                    body: { revision: 1, reason: null },
                },
                { context: user.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(user.peer.list).not.toHaveBeenCalled()
        expect(user.peer.create).not.toHaveBeenCalled()
        expect(user.peer.revoke).not.toHaveBeenCalled()
    })

    it('lets admins list, create and revoke forwarding the actor id', async () => {
        const admin = makeWorld('admin')
        await expect(
            call(controller.list(), { query: {} }, { context: admin.context })
        ).resolves.toEqual({ grants: [GRANT] })
        await expect(
            call(
                controller.create(),
                {
                    projectId: null,
                    environmentId: null,
                    sourceServiceId: SOURCE,
                    targetServiceId: TARGET,
                    allowedScopes: ['peer.read'],
                    allowedAudiences: ['peer'],
                    enabled: true,
                    expiresAt: null,
                    reason: null,
                },
                { context: admin.context }
            )
        ).resolves.toMatchObject({ id: GRANT_ID })
        expect(admin.peer.create).toHaveBeenCalledWith(
            'user-1',
            expect.objectContaining({
                sourceServiceId: SOURCE,
                targetServiceId: TARGET,
            })
        )
        await expect(
            call(
                controller.revoke(),
                {
                    params: { id: GRANT_ID },
                    body: { revision: 1, reason: 'test' },
                },
                { context: admin.context }
            )
        ).resolves.toMatchObject({ status: 'revoked' })
        expect(admin.peer.revoke).toHaveBeenCalledWith('user-1', GRANT_ID, {
            revision: 1,
            reason: 'test',
        })
    })

    it('lets admins manage peer keys while forwarding the actor id', async () => {
        const admin = makeWorld('admin')
        await expect(
            call(
                controller.keysList(),
                { params: { id: GRANT_ID }, query: {} },
                { context: admin.context }
            )
        ).resolves.toEqual({ keys: [KEY] })
        expect(admin.peer.listKeys).toHaveBeenCalledWith(GRANT_ID, {})

        await expect(
            call(
                controller.keysRotate(),
                {
                    params: { id: GRANT_ID },
                    body: { overlapSeconds: 60, revision: 1, reason: 'rotate' },
                },
                { context: admin.context }
            )
        ).resolves.toEqual(KEY)
        expect(admin.peer.rotateKey).toHaveBeenCalledWith('user-1', GRANT_ID, {
            overlapSeconds: 60,
            revision: 1,
            reason: 'rotate',
        })

        await expect(
            call(
                controller.keysRetire(),
                {
                    params: { id: GRANT_ID, keyId: KEY.keyId },
                    body: { reason: 'done' },
                },
                { context: admin.context }
            )
        ).resolves.toMatchObject({ status: 'retired' })
        expect(admin.peer.retireKey).toHaveBeenCalledWith(
            'user-1',
            GRANT_ID,
            KEY.keyId,
            { reason: 'done' }
        )

        await expect(
            call(
                controller.keysRevoke(),
                {
                    params: { id: GRANT_ID, keyId: KEY.keyId },
                    body: { reason: 'compromised' },
                },
                { context: admin.context }
            )
        ).resolves.toMatchObject({ status: 'revoked' })
        expect(admin.peer.revokeKey).toHaveBeenCalledWith(
            'user-1',
            GRANT_ID,
            KEY.keyId,
            { reason: 'compromised' }
        )
    })

    it('refuses non-admins on peer key routes before the service', async () => {
        const user = makeWorld('user')
        await expect(
            call(
                controller.keysList(),
                { params: { id: GRANT_ID }, query: {} },
                { context: user.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                controller.keysRotate(),
                { params: { id: GRANT_ID }, body: {} },
                { context: user.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(user.peer.listKeys).not.toHaveBeenCalled()
        expect(user.peer.rotateKey).not.toHaveBeenCalled()
    })
})
