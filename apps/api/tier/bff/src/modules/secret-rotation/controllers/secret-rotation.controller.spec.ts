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

const POLICY_ID = '11111111-1111-4111-8111-111111111111'
const LEASE_ID = '22222222-2222-4222-8222-222222222222'

const POLICY = {
    id: POLICY_ID,
    organizationId: 'org-1',
    name: 'api-key',
    targetKind: 'api_key' as const,
    targetRef: { apiKeyId: 'key-1' },
    intervalSeconds: 3600,
    leaseTtlSeconds: 0,
    status: 'active' as const,
    enabled: true,
    lastRotatedAt: null,
    nextRotationAt: null,
    lastOutcome: null,
    unsupportedReason: null,
    createdBy: 'user-1',
    createdAt: '2026-12-15T09:00:00.000Z',
    updatedAt: '2026-12-15T09:00:00.000Z',
    rowVersion: 1,
}

const REVEALED = {
    leaseId: LEASE_ID,
    credential: 'one-time-secret',
    revealedAt: '2026-12-15T09:05:00.000Z',
}

function makeWorld(
    role: string | null,
    options: { readonly permissions?: readonly string[] } = {}
) {
    const rotation = {
        list: vi.fn(() => Effect.succeed({ data: [POLICY], total: 1 })),
        create: vi.fn(() => Effect.succeed(POLICY)),
        get: vi.fn(() => Effect.succeed(POLICY)),
        update: vi.fn(() => Effect.succeed(POLICY)),
        remove: vi.fn(() => Effect.succeed({ deleted: true as const })),
        rotateNow: vi.fn(() =>
            Effect.succeed({
                id: '33333333-3333-4333-8333-333333333333',
                policyId: POLICY_ID,
                leaseId: null,
                status: 'succeeded' as const,
                attempt: 1,
                startedAt: '2026-12-15T09:00:00.000Z',
                finishedAt: '2026-12-15T09:00:01.000Z',
                error: null,
                detail: {},
                createdAt: '2026-12-15T09:00:00.000Z',
            })
        ),
        runs: vi.fn(() => Effect.succeed({ data: [] })),
        leases: vi.fn(() => Effect.succeed({ data: [] })),
        health: vi.fn(() =>
            Effect.succeed({
                status: 'never_ran' as const,
                reason: null,
                leaseOwner: null,
                leaseExpiresAt: null,
                lastTickAt: null,
                lastSuccessAt: null,
                lastError: null,
                graceSeconds: 300,
                overduePolicies: 0,
                stalePolicies: 0,
            })
        ),
        reveal: vi.fn(() => Effect.succeed(REVEALED)),
    }
    const session: UserSession | null =
        role === null
            ? null
            : ({
                  session: { id: 'session-1' },
                  user: { id: 'user-1', role, name: 'Ada Lovelace' },
              } as unknown as UserSession)
    const permissions =
        options.permissions ?? (role === null ? [] : capabilitiesOfRole(role))
    const context = {
        request: new Request('http://bff.test/rpc'),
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

describe('secret rotation controller access', () => {
    it('refuses an anonymous caller with 401', async () => {
        const { rotation, context } = makeWorld(null)

        await expect(
            call(
                controller.list(),
                { query: { limit: 50, offset: 0 } },
                { context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(rotation.list).not.toHaveBeenCalled()
    })

    it('refuses a caller with no platform operator role', async () => {
        const { rotation, context } = makeWorld('viewer')

        await expect(
            call(
                controller.list(),
                { query: { limit: 50, offset: 0 } },
                { context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(rotation.list).not.toHaveBeenCalled()
    })

    it('lets an operator list, read health and manage policies', async () => {
        const { rotation, context } = makeWorld('operator')
        const query = { limit: 20, offset: 0, status: 'active' as const }

        await expect(
            call(controller.list(), { query }, { context })
        ).resolves.toMatchObject({ total: 1 })
        await expect(
            call(controller.health(), {}, { context })
        ).resolves.toMatchObject({ status: 'never_ran' })
        await expect(
            call(
                controller.update(),
                {
                    params: { policyId: POLICY_ID },
                    body: { enabled: false, rowVersion: 1 },
                },
                { context }
            )
        ).resolves.toEqual(POLICY)
        await expect(
            call(
                controller.rotateNow(),
                { params: { policyId: POLICY_ID } },
                { context }
            )
        ).resolves.toMatchObject({ status: 'succeeded' })

        expect(rotation.list).toHaveBeenCalledWith(query)
        expect(rotation.health).toHaveBeenCalledWith()
        const operatorActor = {
            userId: 'user-1',
            label: 'Ada Lovelace',
            role: 'operator',
            organizationIds: [],
        }
        expect(rotation.update).toHaveBeenCalledWith(operatorActor, POLICY_ID, {
            enabled: false,
            rowVersion: 1,
        })
        expect(rotation.rotateNow).toHaveBeenCalledWith(
            operatorActor,
            POLICY_ID
        )
    })

    it('forwards create, get, delete, runs and leases inputs', async () => {
        const { rotation, context } = makeWorld('superAdmin')
        const body = {
            name: 'api-key',
            targetKind: 'api_key' as const,
            targetRef: { apiKeyId: 'key-1' },
            intervalSeconds: 3600,
        }

        await expect(
            call(controller.create(), body, { context })
        ).resolves.toEqual(POLICY)
        await expect(
            call(
                controller.get(),
                { params: { policyId: POLICY_ID } },
                { context }
            )
        ).resolves.toEqual(POLICY)
        await expect(
            call(
                controller.delete(),
                { params: { policyId: POLICY_ID } },
                { context }
            )
        ).resolves.toEqual({ deleted: true })
        await expect(
            call(
                controller.runs(),
                { params: { policyId: POLICY_ID }, query: { limit: 10 } },
                { context }
            )
        ).resolves.toEqual({ data: [] })
        await expect(
            call(
                controller.leases(),
                { params: { policyId: POLICY_ID }, query: { limit: 5 } },
                { context }
            )
        ).resolves.toEqual({ data: [] })

        const superAdminActor = {
            userId: 'user-1',
            label: 'Ada Lovelace',
            role: 'superAdmin',
            organizationIds: [],
        }
        expect(rotation.create).toHaveBeenCalledWith(superAdminActor, {
            ...body,
            leaseTtlSeconds: 0,
            enabled: true,
        })
        expect(rotation.get).toHaveBeenCalledWith(POLICY_ID)
        expect(rotation.remove).toHaveBeenCalledWith(superAdminActor, POLICY_ID)
        expect(rotation.runs).toHaveBeenCalledWith(POLICY_ID, 10)
        expect(rotation.leases).toHaveBeenCalledWith(POLICY_ID, 5)
    })

    it('allows only admins with secret:reveal to reveal and passes the credential through', async () => {
        const operator = makeWorld('operator')
        await expect(
            call(
                controller.reveal(),
                { params: { leaseId: LEASE_ID } },
                { context: operator.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(operator.rotation.reveal).not.toHaveBeenCalled()

        const admin = makeWorld('admin')
        await expect(
            call(
                controller.reveal(),
                { params: { leaseId: LEASE_ID } },
                { context: admin.context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(admin.rotation.reveal).not.toHaveBeenCalled()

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
        expect(permittedAdmin.rotation.reveal).toHaveBeenCalledWith(
            {
                userId: 'user-1',
                label: 'Ada Lovelace',
                role: 'admin',
                organizationIds: [],
            },
            LEASE_ID
        )
        expect(
            JSON.stringify(permittedAdmin.rotation.reveal.mock.calls)
        ).not.toContain('one-time-secret')

        const superAdmin = makeWorld('superAdmin')
        await expect(
            call(
                controller.reveal(),
                { params: { leaseId: LEASE_ID } },
                { context: superAdmin.context }
            )
        ).resolves.toEqual(REVEALED)
        expect(superAdmin.rotation.reveal).toHaveBeenCalledWith(
            {
                userId: 'user-1',
                label: 'Ada Lovelace',
                role: 'superAdmin',
                organizationIds: [],
            },
            LEASE_ID
        )
        expect(
            JSON.stringify(superAdmin.rotation.reveal.mock.calls)
        ).not.toContain('one-time-secret')
    })
})
