import { call } from '@orpc/server'
import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SessionResolver } from '@deployer/shared/core/modules/auth/orpc/session-resolver/session-resolver'
import {
    AuthUtilsEmpty,
    type UserSession,
} from '@deployer/shared/core/modules/auth/utils/auth-utils'

import { ProvisioningService } from '../services/provisioning.service'

import { ProvisioningController } from './provisioning.controller'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const SERVER = {
    id: '33333333-3333-4333-8333-333333333333',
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
    ipv4: '203.0.113.77',
    ipv6: null,
    adoptedAt: '2026-12-15T10:00:00.000Z',
    adoptedBy: 'actor-1',
    createdAt: '2026-12-15T10:00:00.000Z',
    updatedAt: '2026-12-15T10:00:00.000Z',
    destroyedAt: null,
}

function makeWorld(role: string | null) {
    const provisioning = {
        adoptServer: vi.fn(() => Effect.succeed(SERVER)),
        accountValidations: vi.fn(() =>
            Effect.succeed([
                {
                    id: '22222222-2222-4222-8222-222222222222',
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
        }).pipe(Context.add(ProvisioningService, provisioning as never)),
    }
    return { provisioning, context }
}

const controller = new ProvisioningController()

describe('provisioning controller access', () => {
    it('refuses anonymous adoption with 401', async () => {
        const { provisioning, context } = makeWorld(null)
        await expect(
            call(
                controller.adoptServer(),
                {
                    accountId: ACCOUNT_ID,
                    providerServerId: '77',
                    proof: 'adopt-proof-2026',
                },
                { context }
            )
        ).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
        expect(provisioning.adoptServer).not.toHaveBeenCalled()
    })

    it('refuses non-operator roles on adoption and validation history with 403', async () => {
        const { provisioning, context } = makeWorld('user')
        await expect(
            call(
                controller.adoptServer(),
                {
                    accountId: ACCOUNT_ID,
                    providerServerId: '77',
                    proof: 'adopt-proof-2026',
                },
                { context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        await expect(
            call(
                controller.accountValidations(),
                { query: { accountId: ACCOUNT_ID } },
                { context }
            )
        ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        expect(provisioning.adoptServer).not.toHaveBeenCalled()
        expect(provisioning.accountValidations).not.toHaveBeenCalled()
    })

    it('lets an operator adopt and read validation history', async () => {
        const { provisioning, context } = makeWorld('operator')
        await expect(
            call(
                controller.adoptServer(),
                {
                    accountId: ACCOUNT_ID,
                    providerServerId: '77',
                    proof: 'adopt-proof-2026',
                },
                { context }
            )
        ).resolves.toEqual(SERVER)
        await expect(
            call(
                controller.accountValidations(),
                { query: { accountId: ACCOUNT_ID } },
                { context }
            )
        ).resolves.toMatchObject({
            validations: [expect.objectContaining({ valid: true })],
        })
        expect(provisioning.accountValidations).toHaveBeenCalledWith(
            ACCOUNT_ID,
            undefined
        )
    })
})
