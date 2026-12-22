import { describe, expect, it } from 'vitest'

import {
    organizationMfaPolicyClearContract,
    organizationMfaPolicyGetContract,
    organizationMfaPolicyUpdateContract,
    organizationMfaPolicyViewSchema,
    securityContract,
} from '@deployer/identity-contracts'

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

const viewBody = {
    organizationId: 'org-1',
    platform: null,
    organization: {
        enabled: true,
        factor: 'totp',
        roles: ['admin'],
        projects: [],
        updatedAt: null,
        updatedBy: 'actor-1',
    },
    effective: {
        enabled: true,
        factor: 'totp',
        roles: ['admin'],
        projects: [],
        updatedAt: null,
        updatedBy: 'actor-1',
    },
}

describe('identity organization MFA policy contract', () => {
    it('mounts the organization procedures on securityContract', () => {
        expect(securityContract.getOrganizationMfaPolicy).toEqual(
            organizationMfaPolicyGetContract
        )
        expect(securityContract.updateOrganizationMfaPolicy).toEqual(
            organizationMfaPolicyUpdateContract
        )
        expect(securityContract.clearOrganizationMfaPolicy).toEqual(
            organizationMfaPolicyClearContract
        )
    })

    it('validates organizationId params for GET and DELETE and rejects empty ids', async () => {
        for (const contract of [
            organizationMfaPolicyGetContract,
            organizationMfaPolicyClearContract,
        ]) {
            const schema = contractInputSchema(contract)
            const ok = await schema['~standard'].validate({
                params: { organizationId: 'org-1' },
            })
            expect(ok).not.toHaveProperty('issues')
            const bad = await schema['~standard'].validate({
                params: { organizationId: '' },
            })
            expect(bad).toHaveProperty('issues')
        }
    })

    it('update accepts params + body and defaults arrays', async () => {
        const schema = contractInputSchema(organizationMfaPolicyUpdateContract)
        const result = await schema['~standard'].validate({
            params: { organizationId: 'org-1' },
            body: { enabled: true, factor: 'passkey' },
        })
        expect(result).not.toHaveProperty('issues')
        expect(result.value).toEqual({
            params: { organizationId: 'org-1' },
            body: {
                enabled: true,
                factor: 'passkey',
                roles: [],
                projects: [],
            },
        })
    })

    it('view schema carries nullable rows and the effective policy', () => {
        expect(organizationMfaPolicyViewSchema.parse(viewBody)).toEqual(
            viewBody
        )
    })
})
