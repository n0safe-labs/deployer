import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Organization-scoped service accounts (`H06`): non-human identities and their rotatable bearer
 * tokens.
 *
 * Account and token views never carry a raw token or its SHA-256 digest. The raw token appears once
 * in a `mintToken` / `rotateToken` answer and cannot be read back afterwards.
 *
 * Procedure paths are `/organizations/{organizationId}/service-accounts...`. The CLI and BFF use
 * the same names (`organization.serviceAccounts.*`). `create` creates only the account; a token is
 * minted by the separate `mintToken` procedure so an account can exist without a credential.
 */

export const serviceAccountScopeTypeSchema = z.enum([
    'project',
    'group',
    'environment',
])
export type ServiceAccountScopeType = z.infer<
    typeof serviceAccountScopeTypeSchema
>

export const serviceAccountStatusSchema = z.enum(['active', 'revoked'])
export type ServiceAccountStatus = z.infer<typeof serviceAccountStatusSchema>

export const serviceAccountTokenSchema = z.object({
    id: z.string(),
    serviceAccountId: z.string(),
    name: z.string().nullable(),
    tokenPrefix: z.string(),
    role: z.string(),
    expiresAt: z.coerce.date(),
    revokedAt: z.coerce.date().nullable(),
    rotatedFromId: z.string().nullable(),
    /** Derived from the successor row whose `rotatedFromId` names this token. */
    rotatedToId: z.string().nullable(),
    lastUsedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
})
export type ServiceAccountToken = z.infer<typeof serviceAccountTokenSchema>

export const serviceAccountMembershipSchema = z.object({
    id: z.string(),
    scopeType: serviceAccountScopeTypeSchema,
    scopeId: z.string(),
    role: z.string(),
    createdAt: z.coerce.date(),
})
export type ServiceAccountMembership = z.infer<
    typeof serviceAccountMembershipSchema
>

export const serviceAccountSchema = z.object({
    id: z.string(),
    organizationId: z.string(),
    name: z.string(),
    description: z.string().nullable(),
    role: z.string(),
    status: serviceAccountStatusSchema,
    createdBy: z.string().nullable(),
    expiresAt: z.coerce.date().nullable(),
    revokedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
    tokens: z.array(serviceAccountTokenSchema),
    memberships: z.array(serviceAccountMembershipSchema),
})
export type ServiceAccount = z.infer<typeof serviceAccountSchema>

/** The raw token in a mint/rotate answer; shown once and never present on a read view. */
export const serviceAccountIssuedTokenSchema = z.object({
    /** Raw bearer token (`dsa_…`), returned exactly once. */
    token: z.string(),
    tokenId: z.string(),
    tokenPrefix: z.string(),
    /** Metadata of the newly issued token row; never its raw value or digest. */
    tokenMetadata: serviceAccountTokenSchema,
})
export type ServiceAccountIssuedToken = z.infer<
    typeof serviceAccountIssuedTokenSchema
>

export const serviceAccountRotatedTokenSchema = z.object({
    token: z.string(),
    tokenId: z.string(),
    tokenPrefix: z.string(),
    tokenMetadata: serviceAccountTokenSchema,
    /** The previous token after its expiry was capped to the overlap end. */
    rotated: serviceAccountTokenSchema,
})
export type ServiceAccountRotatedToken = z.infer<
    typeof serviceAccountRotatedTokenSchema
>

const serviceAccountOps = standard.zod(serviceAccountSchema, 'serviceAccount')
const tokenOps = standard.zod(serviceAccountTokenSchema, 'serviceAccountToken')

const organizationIdParams = z.object({ organizationId: z.string().min(1) })

const accountParams = z.object({
    organizationId: z.string().min(1),
    accountId: z.string().min(1),
})

const tokenParams = z.object({
    organizationId: z.string().min(1),
    accountId: z.string().min(1),
    tokenId: z.string().min(1),
})

const membershipInputSchema = z
    .object({
        scopeType: serviceAccountScopeTypeSchema,
        scopeId: z.string().trim().min(1).max(256),
        role: z.string().trim().min(1).max(64),
    })
    .strict()

const createServiceAccountBody = z
    .object({
        name: z.string().trim().min(1).max(80),
        description: z.string().trim().max(500).nullable().optional(),
        role: z.string().trim().min(1).max(64),
        /** Optional account lifetime: 1..365 days; omitted means no account expiry. */
        expiresInDays: z.number().int().min(1).max(365).optional(),
        memberships: z.array(membershipInputSchema).max(50).optional(),
    })
    .strict()

const mintTokenBody = z
    .object({
        name: z.string().trim().min(1).max(100).nullable().optional(),
        /** Token lifetime: 1..365 days; defaults to 90 days server-side. */
        expiresInDays: z.number().int().min(1).max(365).optional(),
    })
    .strict()

const rotateTokenBody = z
    .object({
        /** Replacement lifetime: 1..365 days; defaults to the current remaining lifetime. */
        expiresInDays: z.number().int().min(1).max(365).optional(),
        /** Dual-token overlap window: 1..72 hours; defaults to 24 hours. */
        overlapHours: z.number().int().min(1).max(72).optional(),
    })
    .strict()

/** Every service account of one organization (`owner`/`admin` membership required). */
export const organizationServiceAccountsListContract = serviceAccountOps
    .list()
    .path('/organizations/{organizationId}/service-accounts')
    .input((b) => b.params(organizationIdParams))
    .output(z.object({ data: z.array(serviceAccountSchema) }))
    .tags('Organization service accounts')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** One service account with its token metadata and scoped memberships. */
export const organizationServiceAccountsGetContract = serviceAccountOps
    .read({ idFieldName: 'accountId' })
    .path('/organizations/{organizationId}/service-accounts/{accountId}')
    .input((b) => b.params(accountParams))
    .output(serviceAccountSchema)
    .tags('Organization service accounts')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Create a service account bound to the organization.
 *
 * The account role is a platform role strictly ranked below the caller's platform role. Optional
 * memberships bind narrower project/group/environment scopes inside the same organization.
 */
export const organizationServiceAccountsCreateContract = serviceAccountOps
    .create({ bodySchema: createServiceAccountBody })
    .path('/organizations/{organizationId}/service-accounts')
    .input((b) => b.params(organizationIdParams).body(createServiceAccountBody))
    .output(serviceAccountSchema)
    .tags('Organization service accounts')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Soft-revoke the account and every active token it owns, in one transaction. */
export const organizationServiceAccountsRevokeContract = serviceAccountOps
    .delete({ idFieldName: 'accountId' })
    .path('/organizations/{organizationId}/service-accounts/{accountId}')
    .input((b) => b.params(accountParams))
    .output(z.object({ revoked: z.literal(true) }))
    .tags('Organization service accounts')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Mint a new bearer token for an active service account. The raw token is returned once. */
export const organizationServiceAccountsMintTokenContract = tokenOps
    .create({ bodySchema: mintTokenBody })
    .path('/organizations/{organizationId}/service-accounts/{accountId}/tokens')
    .input((b) => b.params(accountParams).body(mintTokenBody))
    .output(serviceAccountIssuedTokenSchema)
    .tags('Organization service accounts')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/**
 * Rotate a token: mint a replacement with the same role/organization and cap the old token's
 * expiry to the overlap end (default 24h, max 72h). The raw replacement is returned once.
 */
export const organizationServiceAccountsRotateTokenContract = tokenOps
    .create({ bodySchema: rotateTokenBody })
    .path(
        '/organizations/{organizationId}/service-accounts/{accountId}/tokens/{tokenId}/rotate'
    )
    .input((b) => b.params(tokenParams).body(rotateTokenBody))
    .output(serviceAccountRotatedTokenSchema)
    .tags('Organization service accounts')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

/** Revoke one token. Revoking the last token is allowed; the account stays live. */
export const organizationServiceAccountsRevokeTokenContract = tokenOps
    .delete({ idFieldName: 'tokenId' })
    .path(
        '/organizations/{organizationId}/service-accounts/{accountId}/tokens/{tokenId}'
    )
    .input((b) => b.params(tokenParams))
    .output(z.object({ revoked: z.literal(true) }))
    .tags('Organization service accounts')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const serviceAccountContracts = {
    list: organizationServiceAccountsListContract,
    get: organizationServiceAccountsGetContract,
    create: organizationServiceAccountsCreateContract,
    revoke: organizationServiceAccountsRevokeContract,
    mintToken: organizationServiceAccountsMintTokenContract,
    rotateToken: organizationServiceAccountsRotateTokenContract,
    revokeToken: organizationServiceAccountsRevokeTokenContract,
} as const
