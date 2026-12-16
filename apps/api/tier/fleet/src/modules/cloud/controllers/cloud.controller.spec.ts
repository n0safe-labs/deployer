import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import { FleetConflict } from '@/core/fleet.errors'

import { CloudAccountsService } from '../services/cloud-accounts/cloud-accounts.service'
import {
    CloudProvisioningService,
    type CloudProvisioningServiceShape,
} from '../services/cloud-provisioning/cloud-provisioning.service'

import { CloudController } from './cloud.controller'

const auth = vi.hoisted(() => ({ requireAuth: vi.fn() }))

vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@deployer/shared/core/modules/auth/orpc/middlewares')
            >()
        const { os } = await import('@orpc/server')
        auth.requireAuth.mockImplementation(() =>
            os.$context().middleware(({ next }) => next())
        )
        return { ...actual, requireAuth: auth.requireAuth }
    }
)

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const SERVER_ID = '22222222-2222-4222-8222-222222222222'

const accounts = {
    listValidations: vi.fn(() =>
        Effect.succeed([
            {
                id: '33333333-3333-4333-8333-333333333333',
                accountId: ACCOUNT_ID,
                valid: true,
                detail: null,
                checkedAt: '2026-12-15T10:00:00.000Z',
                actorId: null,
                createdAt: '2026-12-15T10:00:00.000Z',
            },
        ])
    ),
}

const provisioning = {
    adoptServer: vi.fn<CloudProvisioningServiceShape['adoptServer']>(() =>
        Effect.succeed({
            id: SERVER_ID,
            accountId: ACCOUNT_ID,
            accountLabel: 'main',
            provider: 'hetzner',
            providerServerId: '77',
            name: 'unowned-1',
            region: 'fsn1',
            size: 'cx22',
            image: 'ubuntu-24.04',
            sshKeyIds: [],
            labels: {},
            status: 'running',
            lastError: null,
            ipv4: null,
            ipv6: null,
            adoptedAt: '2026-12-15T10:00:00.000Z',
            adoptedBy: 'u1',
            createdAt: '2026-12-15T10:00:00.000Z',
            updatedAt: '2026-12-15T10:00:00.000Z',
            destroyedAt: null,
        })
    ),
}

const policy = {
    store: {
        capabilities: () => Promise.resolve({ permissions: [], sources: [] }),
    },
    mode: 'off',
} as const

const context = (role: string) => ({
    ...effectContext(
        Context.make(CloudAccountsService, accounts as never).pipe(
            Context.add(CloudProvisioningService, provisioning as never),
            Context.add(CurrentActor, Actor.user('u1', role, 's1')),
            Context.add(AccessPolicy, policy)
        )
    ),
    auth: { isLoggedIn: true, session: { id: 's1' }, user: { id: 'u1', role } },
    request: { headers: { 'x-correlation-id': 'c-1' } },
})

const controller = new CloudController()

describe('CloudController lifecycle authorization', () => {
    it('refuses non-operator roles on adoption and validation history', async () => {
        for (const role of ['viewer', 'user']) {
            await expect(
                callProcedure(
                    controller.adoptServer(),
                    {
                        accountId: ACCOUNT_ID,
                        providerServerId: '77',
                        proof: 'adopt-proof-2026',
                    },
                    context(role)
                )
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
            await expect(
                callProcedure(
                    controller.listAccountValidations(),
                    {
                        params: { id: ACCOUNT_ID },
                        query: { limit: 10 },
                    },
                    context(role)
                )
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
        expect(provisioning.adoptServer).not.toHaveBeenCalled()
        expect(accounts.listValidations).not.toHaveBeenCalled()
    })

    it('lets an operator adopt and read validation history', async () => {
        await expect(
            callProcedure(
                controller.adoptServer(),
                {
                    accountId: ACCOUNT_ID,
                    providerServerId: '77',
                    proof: 'adopt-proof-2026',
                },
                context('operator')
            )
        ).resolves.toMatchObject({ providerServerId: '77' })
        await expect(
            callProcedure(
                controller.listAccountValidations(),
                {
                    params: { id: ACCOUNT_ID },
                    query: { limit: 10 },
                },
                context('operator')
            )
        ).resolves.toMatchObject({
            validations: [expect.objectContaining({ accountId: ACCOUNT_ID })],
        })
        expect(provisioning.adoptServer).toHaveBeenCalledWith({
            accountId: ACCOUNT_ID,
            providerServerId: '77',
            proof: 'adopt-proof-2026',
        })
        expect(accounts.listValidations).toHaveBeenCalledWith(ACCOUNT_ID, 10)
    })

    it('returns a typed conflict when the operator proof does not match', async () => {
        provisioning.adoptServer.mockReturnValueOnce(
            Effect.fail(
                new FleetConflict({
                    reason: 'ownership proof missing or does not match',
                })
            )
        )
        await expect(
            callProcedure(
                controller.adoptServer(),
                {
                    accountId: ACCOUNT_ID,
                    providerServerId: '77',
                    proof: 'wrong-proof',
                },
                context('operator')
            )
        ).rejects.toMatchObject({
            code: 'CONFLICT',
            message: expect.stringContaining('ownership proof'),
        })
    })
})
