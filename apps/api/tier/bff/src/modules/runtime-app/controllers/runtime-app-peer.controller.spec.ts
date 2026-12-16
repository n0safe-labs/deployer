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
})
