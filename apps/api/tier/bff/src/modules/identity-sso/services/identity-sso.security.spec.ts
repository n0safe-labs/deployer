import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    bffOrganizationMfaPolicyGetContract,
    bffOrganizationMfaPolicyUpdateContract,
} from '@deployer/bff-contracts/modules/identity-sso'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { IdentitySsoService } from './identity-sso.service'

const mfaPolicy = {
    enabled: true,
    factor: 'passkey' as const,
    roles: ['admin'],
    projects: [],
    updatedAt: new Date('2026-12-16T00:00:00.000Z'),
    updatedBy: 'actor-1',
}

const view = {
    organizationId: 'org-1',
    platform: { ...mfaPolicy, factor: 'totp' as const },
    organization: mfaPolicy,
    effective: mfaPolicy,
}

const updateBody = {
    enabled: true,
    factor: 'passkey' as const,
    roles: ['admin'],
    projects: [],
}

function makeService() {
    const security = {
        getMfaPolicy: vi.fn(() => Effect.succeed(mfaPolicy)),
        updateMfaPolicy: vi.fn(() => Effect.succeed(mfaPolicy)),
        getOrganizationMfaPolicy: vi.fn(() => Effect.succeed(view)),
        updateOrganizationMfaPolicy: vi.fn(() => Effect.succeed(view)),
        clearOrganizationMfaPolicy: vi.fn(() => Effect.succeed(view)),
    }
    const ports = { effect: { security } }
    const provide = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.provideService(
            effect as Effect.Effect<A, E, IdentityReadsPort>,
            IdentityReadsPort,
            ports as unknown as IdentityReadsPort['Service']
        )
    return { security, provide }
}

type ValidateFn = (
    input: unknown
) =>
    | Promise<{ issues?: unknown; value?: unknown }>
    | { issues?: unknown; value?: unknown }

interface StandardSchemaLike {
    '~standard': { validate: ValidateFn }
}

interface BuiltContract {
    '~orpc': { inputSchemas?: readonly unknown[] }
}

function contractInputSchema(contract: BuiltContract): StandardSchemaLike {
    const schema = contract['~orpc'].inputSchemas?.[0] as
        StandardSchemaLike | undefined
    if (schema === undefined) {
        throw new Error('the contract declares no input schema')
    }
    return schema
}

describe('IdentitySsoService organization MFA policy', () => {
    it('forwards platform MFA policy reads and writes unchanged', async () => {
        const { security, provide } = makeService()
        const service = new IdentitySsoService.live()

        await Effect.runPromise(provide(service.getMfaPolicy()))
        expect(security.getMfaPolicy).toHaveBeenCalledWith({})

        await Effect.runPromise(provide(service.updateMfaPolicy(updateBody)))
        expect(security.updateMfaPolicy).toHaveBeenCalledWith(updateBody)
    })

    it('forwards organization policy get/update/clear params and body', async () => {
        const { security, provide } = makeService()
        const service = new IdentitySsoService.live()

        const fetched = await Effect.runPromise(
            provide(service.getOrganizationMfaPolicy('org-1'))
        )
        expect(fetched.organizationId).toBe('org-1')
        expect(security.getOrganizationMfaPolicy).toHaveBeenCalledWith({
            params: { organizationId: 'org-1' },
        })

        await Effect.runPromise(
            provide(service.updateOrganizationMfaPolicy('org-1', updateBody))
        )
        expect(security.updateOrganizationMfaPolicy).toHaveBeenCalledWith({
            params: { organizationId: 'org-1' },
            body: updateBody,
        })

        await Effect.runPromise(
            provide(service.clearOrganizationMfaPolicy('org-1'))
        )
        expect(security.clearOrganizationMfaPolicy).toHaveBeenCalledWith({
            params: { organizationId: 'org-1' },
        })
    })

    it('passes a typed identity refusal through untouched', async () => {
        const { security, provide } = makeService()
        const refusal = Object.assign(new Error('cross-organization refused'), {
            kind: 'forbidden',
        })
        security.getOrganizationMfaPolicy.mockReturnValueOnce(
            Effect.fail(refusal) as never
        )
        security.updateOrganizationMfaPolicy.mockReturnValueOnce(
            Effect.fail(refusal) as never
        )
        security.clearOrganizationMfaPolicy.mockReturnValueOnce(
            Effect.fail(refusal) as never
        )
        const service = new IdentitySsoService.live()

        const read = await Effect.runPromise(
            Effect.flip(provide(service.getOrganizationMfaPolicy('org-b')))
        )
        expect(read).toBe(refusal)
        const write = await Effect.runPromise(
            Effect.flip(
                provide(
                    service.updateOrganizationMfaPolicy('org-b', updateBody)
                )
            )
        )
        expect(write).toBe(refusal)
        const cleared = await Effect.runPromise(
            Effect.flip(provide(service.clearOrganizationMfaPolicy('org-b')))
        )
        expect(cleared).toBe(refusal)
    })
})

describe('identitySso organization MFA policy contracts', () => {
    it('GET validates organizationId params and rejects an empty id', async () => {
        const schema = contractInputSchema(bffOrganizationMfaPolicyGetContract)
        const ok = await schema['~standard'].validate({
            params: { organizationId: 'org-1' },
        })
        expect(ok).not.toHaveProperty('issues')
        expect(ok.value).toEqual({ params: { organizationId: 'org-1' } })

        const bad = await schema['~standard'].validate({
            params: { organizationId: '' },
        })
        expect(bad).toHaveProperty('issues')
    })

    it('update validates params + body and defaults arrays', async () => {
        const schema = contractInputSchema(
            bffOrganizationMfaPolicyUpdateContract
        )
        const ok = await schema['~standard'].validate({
            params: { organizationId: 'org-1' },
            body: { enabled: true, factor: 'passkey' },
        })
        expect(ok).not.toHaveProperty('issues')
        expect(ok.value).toEqual({
            params: { organizationId: 'org-1' },
            body: {
                enabled: true,
                factor: 'passkey',
                roles: [],
                projects: [],
            },
        })
    })
})
