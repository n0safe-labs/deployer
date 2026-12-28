import { describe, expect, it } from 'vitest'

import {
    identityInternalReadsContract,
    identityInternalReadsOrganizationMembershipInputSchema,
    identityInternalReadsUserByEmailInputSchema,
    identityInternalReadsUserEmailByIdInputSchema,
    identityInternalReadsUserNamesByIdsInputSchema,
} from './internal'

type OpenApiMeta = {
    readonly prefix?: string
    readonly path?: string
    readonly method?: string
}

function routes(node: unknown, prefix = ''): string[] {
    if (node === null || typeof node !== 'object') return []
    const meta = (
        node as { '~orpc'?: { meta?: { '~openapi'?: OpenApiMeta } } }
    )['~orpc']?.meta?.['~openapi']
    const effectivePrefix = meta?.prefix ?? prefix
    if (meta?.method !== undefined) {
        const path = `${effectivePrefix}${meta.path ?? ''}`.replace(/\/$/, '')
        return [`${meta.method} ${path}`]
    }
    return Object.entries(node as Record<string, unknown>).flatMap(
        ([key, child]) =>
            key === '~orpc' ? [] : routes(child, effectivePrefix)
    )
}

describe('identity internal reads contract', () => {
    it('registers peer-only operations under the reads prefix', () => {
        expect(Object.keys(identityInternalReadsContract)).toEqual([
            'organizationMembership',
            'userByEmail',
            'userNamesByIds',
            'userEmailById',
            'encryptedColumnKeyCounts',
        ])
        expect(routes(identityInternalReadsContract).sort()).toEqual(
            [
                'POST /internal/identity/reads/organization-membership',
                'POST /internal/identity/reads/user-by-email',
                'POST /internal/identity/reads/user-email-by-id',
                'POST /internal/identity/reads/user-names-by-ids',
                'POST /internal/identity/reads/encrypted-column-key-counts',
            ].sort()
        )
    })

    it('bounds lookup inputs', () => {
        expect(
            identityInternalReadsUserByEmailInputSchema.safeParse({
                email: 'ada@example.com',
            }).success
        ).toBe(true)
        expect(
            identityInternalReadsUserByEmailInputSchema.safeParse({ email: '' })
                .success
        ).toBe(false)
        expect(
            identityInternalReadsUserByEmailInputSchema.safeParse({
                email: `${'a'.repeat(320)}@x`,
            }).success
        ).toBe(false)
        expect(
            identityInternalReadsUserNamesByIdsInputSchema.safeParse({
                ids: Array.from({ length: 501 }, (_, i) => `user-${i}`),
            }).success
        ).toBe(false)
        expect(
            identityInternalReadsOrganizationMembershipInputSchema.safeParse({
                organizationId: 'org-1',
                userId: 'user-1',
            }).success
        ).toBe(true)
        expect(
            identityInternalReadsUserEmailByIdInputSchema.safeParse({
                userId: 'user-1',
            }).success
        ).toBe(true)
    })
})
