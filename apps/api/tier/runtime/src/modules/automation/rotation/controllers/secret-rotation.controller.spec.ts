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

import { SecretRotationService } from '../services/secret-rotation.service'

import { SecretRotationController } from './secret-rotation.controller'

const LEASE_ID = '22222222-2222-4222-8222-222222222222'
const REVEALED = {
    leaseId: LEASE_ID,
    credential: 'one-time-secret-credential',
    revealedAt: '2026-12-16T10:00:00.000Z',
}

function makeWorld(
    role: string | null,
    options: { readonly permissions?: readonly string[] } = {}
) {
    const rotation = {
        revealLease: vi.fn(() => Effect.succeed(REVEALED)),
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
            Context.add(SecretRotationService, rotation as never),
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
    return { rotation, context }
}

const controller = new SecretRotationController()

describe('runtime secret rotation reveal authorization', () => {
    it('requires secret:reveal beside the admin role gate and passes the one-time credential through', async () => {
        const anonymous = makeWorld(null)
        await expect(
            call(
                controller.reveal(),
                { params: { leaseId: LEASE_ID } },
                { context: anonymous.context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(anonymous.rotation.revealLease).not.toHaveBeenCalled()

        const operator = makeWorld('operator')
        await expect(
            call(
                controller.reveal(),
                { params: { leaseId: LEASE_ID } },
                { context: operator.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(operator.rotation.revealLease).not.toHaveBeenCalled()

        const admin = makeWorld('admin')
        await expect(
            call(
                controller.reveal(),
                { params: { leaseId: LEASE_ID } },
                { context: admin.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(admin.rotation.revealLease).not.toHaveBeenCalled()

        const permittedAdmin = makeWorld('admin', {
            permissions: ['secret:reveal'],
        })
        await expect(
            call(
                controller.reveal(),
                { params: { leaseId: LEASE_ID } },
                { context: permittedAdmin.context }
            )
        ).resolves.toEqual(REVEALED)
        expect(permittedAdmin.rotation.revealLease).toHaveBeenCalledWith(
            LEASE_ID,
            'user-1',
            expect.any(Date)
        )
        expect(
            JSON.stringify(permittedAdmin.rotation.revealLease.mock.calls)
        ).not.toContain('one-time-secret-credential')

        const superAdmin = makeWorld('superAdmin')
        await expect(
            call(
                controller.reveal(),
                { params: { leaseId: LEASE_ID } },
                { context: superAdmin.context }
            )
        ).resolves.toEqual(REVEALED)
        expect(superAdmin.rotation.revealLease).toHaveBeenCalledWith(
            LEASE_ID,
            'user-1',
            expect.any(Date)
        )
        expect(
            JSON.stringify(superAdmin.rotation.revealLease.mock.calls)
        ).not.toContain('one-time-secret-credential')
    })
})
