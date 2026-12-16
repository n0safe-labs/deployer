import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { ProvisioningClientsPort } from '../provisioning.clients.port'

import { ProvisioningService } from './provisioning.service'

const ACCOUNT_ID = '11111111-1111-4111-8111-111111111111'
const VALIDATION = {
    id: '22222222-2222-4222-8222-222222222222',
    accountId: ACCOUNT_ID,
    valid: false,
    detail: 'revoked',
    checkedAt: '2026-12-15T10:00:00.000Z',
    actorId: 'actor-1',
    createdAt: '2026-12-15T10:00:00.000Z',
}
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

function setup(api: Record<string, unknown>) {
    const service = provideTo(new ProvisioningService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(ProvisioningClientsPort, {
                effectFor: vi.fn(() => api),
            } as never)
        )
    )
    return service
}

describe('ProvisioningService cloud lifecycle', () => {
    it('forwards adoption to the fleet contract and returns its answer', async () => {
        const adopt = vi.fn(() => Effect.succeed(SERVER))
        const service = setup({ servers: { adopt } })

        const result = await Effect.runPromise(
            service.adoptServer({
                accountId: ACCOUNT_ID,
                providerServerId: '77',
                proof: 'adopt-proof-2026',
            })
        )

        expect(adopt).toHaveBeenCalledWith({
            accountId: ACCOUNT_ID,
            providerServerId: '77',
            proof: 'adopt-proof-2026',
        })
        expect(result).toEqual(SERVER)
    })

    it('propagates a fleet refusal on adoption instead of faking success', async () => {
        const refusal = { code: 'CONFLICT', message: 'ownership proof missing' }
        const adopt = vi.fn(() => Effect.fail(refusal))
        const service = setup({ servers: { adopt } })

        await expect(
            Effect.runPromise(
                service.adoptServer({
                    accountId: ACCOUNT_ID,
                    providerServerId: '77',
                    proof: 'wrong-proof',
                })
            )
        ).rejects.toBe(refusal)
    })

    it('reads persisted validation history for one account', async () => {
        const validations = vi.fn(() =>
            Effect.succeed({ validations: [VALIDATION] })
        )
        const service = setup({ accounts: { validations } })

        const result = await Effect.runPromise(
            service.accountValidations(ACCOUNT_ID, 25)
        )

        expect(validations).toHaveBeenCalledWith({
            params: { id: ACCOUNT_ID },
            query: { limit: 25 },
        })
        expect(result).toEqual([VALIDATION])
    })
})
