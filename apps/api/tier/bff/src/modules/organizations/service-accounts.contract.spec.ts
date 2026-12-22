import { describe, expect, it } from 'vitest'

import {
    organizationServiceAccountCreateBodySchema,
    organizationServiceAccountMintTokenBodySchema,
    organizationServiceAccountRotateTokenBodySchema,
    organizationsContract,
} from '@deployer/bff-contracts/modules/organizations'
import {
    organizationServiceAccountsCreateContract,
    organizationServiceAccountsRevokeContract,
    organizationServiceAccountsMintTokenContract,
    organizationServiceAccountsRotateTokenContract,
    organizationServiceAccountsRevokeTokenContract,
    serviceAccountTokenSchema,
} from '@deployer/identity-contracts/modules/organization/service-account'

interface BuiltContract {
    readonly '~orpc': {
        readonly meta?: Record<string, unknown>
        readonly inputSchemas?: readonly StandardSchemaLike[]
        readonly outputSchema?: StandardSchemaLike
    }
}

interface StandardSchemaLike {
    readonly '~standard': {
        readonly validate: (
            input: unknown
        ) => Promise<{ issues?: unknown }> | { issues?: unknown }
    }
}

const metaOf = (contract: BuiltContract) =>
    contract['~orpc'].meta?.['~openapi'] as
        { readonly method?: string; readonly path?: string } | undefined

async function validates(contract: BuiltContract, input: unknown) {
    const schema = contract['~orpc'].inputSchemas?.[0]
    expect(schema).toBeDefined()
    const result = await schema?.['~standard'].validate(input)
    return result?.issues === undefined
}

describe('service-account contracts', () => {
    it('mirror the procedure names and paths on both surfaces', () => {
        expect(Object.keys(organizationsContract.serviceAccounts)).toEqual([
            'list',
            'get',
            'create',
            'revoke',
            'mintToken',
            'rotateToken',
            'revokeToken',
        ])
        expect(
            metaOf(
                organizationServiceAccountsCreateContract as unknown as BuiltContract
            )
        ).toMatchObject({
            method: 'POST',
            path: '/organizations/{organizationId}/service-accounts',
        })
        expect(
            metaOf(
                organizationServiceAccountsCreateContract as unknown as BuiltContract
            )?.path
        ).toBe(
            metaOf(
                organizationsContract.serviceAccounts
                    .create as unknown as BuiltContract
            )?.path
        )
        expect(
            metaOf(
                organizationServiceAccountsMintTokenContract as unknown as BuiltContract
            )?.path
        ).toBe(
            '/organizations/{organizationId}/service-accounts/{accountId}/tokens'
        )
        expect(
            metaOf(
                organizationServiceAccountsRotateTokenContract as unknown as BuiltContract
            )?.path
        ).toBe(
            '/organizations/{organizationId}/service-accounts/{accountId}/tokens/{tokenId}/rotate'
        )
        expect(
            metaOf(
                organizationServiceAccountsRevokeTokenContract as unknown as BuiltContract
            )?.path
        ).toBe(
            '/organizations/{organizationId}/service-accounts/{accountId}/tokens/{tokenId}'
        )
        expect(
            metaOf(
                organizationServiceAccountsRevokeContract as unknown as BuiltContract
            )?.path
        ).toBe('/organizations/{organizationId}/service-accounts/{accountId}')
    })

    it('bounds every input field', async () => {
        expect(
            organizationServiceAccountCreateBodySchema.safeParse({
                name: 'ci',
                role: 'viewer',
                expiresInDays: 30,
                memberships: [
                    { scopeType: 'project', scopeId: 'p-1', role: 'member' },
                ],
            }).success
        ).toBe(true)
        expect(
            organizationServiceAccountCreateBodySchema.safeParse({
                name: 'ci',
                role: 'viewer',
                expiresInDays: 366,
            }).success
        ).toBe(false)
        expect(
            organizationServiceAccountCreateBodySchema.safeParse({
                name: 'ci',
                role: 'viewer',
                memberships: [
                    { scopeType: 'tenant', scopeId: 'x', role: 'member' },
                ],
            }).success
        ).toBe(false)
        expect(
            organizationServiceAccountMintTokenBodySchema.safeParse({
                name: 'x'.repeat(101),
            }).success
        ).toBe(false)
        expect(
            organizationServiceAccountRotateTokenBodySchema.safeParse({
                overlapHours: 73,
            }).success
        ).toBe(false)
        expect(
            await validates(
                organizationServiceAccountsCreateContract as unknown as BuiltContract,
                {
                    params: { organizationId: 'org-1' },
                    body: { name: 'ci', role: 'viewer' },
                }
            )
        ).toBe(true)
        expect(
            await validates(
                organizationServiceAccountsCreateContract as unknown as BuiltContract,
                {
                    params: { organizationId: 'org-1' },
                    body: { name: '', role: 'viewer' },
                }
            )
        ).toBe(false)
    })

    it('never exposes raw token or token hash on a read view', () => {
        const keys = Object.keys(serviceAccountTokenSchema.shape)
        expect(keys).not.toContain('tokenHash')
        expect(keys).not.toContain('hash')
        expect(keys).not.toContain('token')
        expect(
            serviceAccountTokenSchema.safeParse({
                id: 'tok-1',
                serviceAccountId: 'sa-1',
                name: null,
                tokenPrefix: 'dsa_abcdefgh',
                role: 'viewer',
                expiresAt: new Date(),
                revokedAt: null,
                rotatedFromId: null,
                rotatedToId: null,
                lastUsedAt: null,
                createdAt: new Date(),
            }).success
        ).toBe(true)
    })
})
