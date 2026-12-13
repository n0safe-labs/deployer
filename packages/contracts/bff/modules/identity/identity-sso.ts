import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Enterprise identity for the dashboard (`SEC-080`, `SEC-081`).
 *
 * The shapes are the ones the identity service validates. This module is deliberately self-contained: `bff-contracts`
 * does not depend on `identity-contracts` (the BFF talks to identity over its client port), and a settings screen must
 * not import a service package. When the BFF controller lands it mounts this namespace; the dashboard imports the deep
 * module until `packages/contracts/bff/index.ts` re-exports it.
 */

export const ssoRoleMappingSchema = z.object({
    value: z.string().min(1).max(200),
    role: z.string().min(2).max(32),
})

/** A provider as the admin screen reads it. `clientSecret` is write-only; `hasClientSecret` is the read. */
export const ssoProviderSchema = z.object({
    id: z.uuid(),
    providerId: z
        .string()
        .min(2)
        .max(32)
        .regex(/^[a-z][a-z0-9_-]*$/, 'lowercase slug, starting with a letter'),
    name: z.string().min(2).max(80),
    kind: z.enum(['oidc', 'oauth2']),
    discoveryUrl: z.url().nullable(),
    authorizationUrl: z.url().nullable(),
    tokenUrl: z.url().nullable(),
    userInfoUrl: z.url().nullable(),
    clientId: z.string().min(1).max(300),
    scopes: z.array(z.string().min(1).max(100)).max(30),
    emailDomains: z.array(z.string().min(1).max(253)).max(50),
    groupClaim: z.string().min(1).max(80),
    roleMappings: z.array(ssoRoleMappingSchema).max(100),
    defaultRole: z.string().min(2).max(32).nullable(),
    jitProvisioning: z.boolean(),
    enabled: z.boolean(),
    hasClientSecret: z.boolean(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type SsoProviderView = z.output<typeof ssoProviderSchema>

/** The public provider picker: no client id, no endpoint, no secret. */
export const ssoPublicProviderSchema = z.object({
    providerId: z.string(),
    name: z.string(),
    emailDomains: z.array(z.string()),
})

export type SsoPublicProviderView = z.output<typeof ssoPublicProviderSchema>

const providerBody = z.object({
    providerId: z
        .string()
        .min(2)
        .max(32)
        .regex(/^[a-z][a-z0-9_-]*$/),
    name: z.string().min(2).max(80),
    kind: z.enum(['oidc', 'oauth2']).default('oidc'),
    discoveryUrl: z.url().nullable().default(null),
    authorizationUrl: z.url().nullable().default(null),
    tokenUrl: z.url().nullable().default(null),
    userInfoUrl: z.url().nullable().default(null),
    clientId: z.string().min(1).max(300),
    /** Required on create; omitted on update keeps the sealed secret. */
    clientSecret: z.string().min(1).max(2000).optional(),
    scopes: z.array(z.string().min(1).max(100)).max(30).default([]),
    emailDomains: z.array(z.string().min(1).max(253)).max(50).default([]),
    groupClaim: z.string().min(1).max(80).default('groups'),
    roleMappings: z.array(ssoRoleMappingSchema).max(100).default([]),
    defaultRole: z.string().min(2).max(32).nullable().default(null),
    jitProvisioning: z.boolean().default(true),
    enabled: z.boolean().default(true),
})

export const ssoProviderCreateBody = providerBody.superRefine((body, ctx) => {
    if (body.clientSecret === undefined) {
        ctx.addIssue({
            code: 'custom',
            path: ['clientSecret'],
            message: 'a client secret is required when creating a provider',
        })
    }
})

export const ssoProviderUpdateBody = providerBody
    .omit({ providerId: true, clientSecret: true })
    .partial()
    .extend({ clientSecret: z.string().min(1).max(2000).optional() })

export const scimTokenSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    createdAt: z.coerce.date(),
    lastUsedAt: z.coerce.date().nullable(),
    revokedAt: z.coerce.date().nullable(),
    active: z.boolean(),
})

export type ScimTokenView = z.output<typeof scimTokenSchema>

export const scimTokenCreateBody = z.object({
    name: z.string().min(2).max(80),
})

/**
 * The organisation's sign-in factor policy (`AUTH-064`).
 *
 * The identity service owns the row and enforces it through the catalogue snapshot; this module only carries the shape
 * the settings screen reads and writes. `roles` empty means every role; `projects` empty means every project.
 */
export const mfaPolicyFactorSchema = z.enum(['totp', 'passkey', 'either'])

export const mfaPolicySchema = z.object({
    enabled: z.boolean(),
    factor: mfaPolicyFactorSchema,
    roles: z.array(z.string().min(1).max(32)).max(50),
    projects: z.array(z.string().min(1)).max(100),
    updatedAt: z.coerce.date().nullable(),
    updatedBy: z.string().nullable(),
})

export type MfaPolicyView = z.output<typeof mfaPolicySchema>

export const mfaPolicyUpdateBody = z
    .object({
        enabled: z.boolean(),
        factor: mfaPolicyFactorSchema,
        roles: z.array(z.string().min(1).max(32)).max(50).default([]),
        projects: z.array(z.string().min(1)).max(100).default([]),
    })
    .strict()

export const authEmailOutboxSchema = z.object({
    id: z.uuid(),
    kind: z.string(),
    recipient: z.string(),
    subject: z.string(),
    status: z.enum(['pending', 'sending', 'sent', 'failed']),
    attempts: z.number().int(),
    lastError: z.string().nullable(),
    sentAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
})

export type AuthEmailOutboxView = z.output<typeof authEmailOutboxSchema>

const providerOps = standard.zod(ssoProviderSchema, 'ssoProvider')

export const bffSsoProviderListContract = providerOps
    .list()
    .path('/identity-sso/providers')
    .input(z.object({}).optional())
    .output(
        z.object({
            items: z.array(ssoProviderSchema),
            restartRequired: z.boolean(),
        })
    )
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSsoProviderCreateContract = providerOps
    .create()
    .path('/identity-sso/providers')
    .input((b) => b.body(ssoProviderCreateBody))
    .output(ssoProviderSchema)
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSsoProviderUpdateContract = providerOps
    .patch()
    .path('/identity-sso/providers/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(ssoProviderUpdateBody)
    )
    .output(ssoProviderSchema)
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSsoProviderRemoveContract = providerOps
    .delete()
    .path('/identity-sso/providers/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ deleted: z.literal(true) }))
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSsoProviderProbeContract = providerOps
    .create()
    .path('/identity-sso/providers/probe')
    .input((b) => b.body(z.object({ discoveryUrl: z.url() })))
    .output(
        z.object({
            issuer: z.string(),
            authorizationEndpoint: z.string(),
            tokenEndpoint: z.string(),
            userInfoEndpoint: z.string().nullable(),
            supportsIdToken: z.boolean(),
        })
    )
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSsoPublicProvidersContract = providerOps
    .list()
    .path('/identity-sso/public/providers')
    .input(z.object({}).optional())
    .output(z.object({ items: z.array(ssoPublicProviderSchema) }))
    .tags('SSO')
    .errors(() => [])
    .build()

const tokenOps = standard.zod(scimTokenSchema, 'scimToken')

export const bffScimTokenListContract = tokenOps
    .list()
    .path('/identity-sso/scim-tokens')
    .input(z.object({}).optional())
    .output(z.object({ items: z.array(scimTokenSchema) }))
    .tags('SCIM')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffScimTokenCreateContract = tokenOps
    .create()
    .path('/identity-sso/scim-tokens')
    .input((b) => b.body(scimTokenCreateBody))
    .output(z.object({ token: z.string(), item: scimTokenSchema }))
    .tags('SCIM')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffScimTokenRevokeContract = tokenOps
    .delete()
    .path('/identity-sso/scim-tokens/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ revoked: z.literal(true) }))
    .tags('SCIM')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

const mfaPolicyOps = standard.zod(mfaPolicySchema, 'mfaPolicy')

export const bffMfaPolicyGetContract = mfaPolicyOps
    .read()
    .path('/identity-sso/security/mfa-policy')
    .input(z.object({}))
    .output(mfaPolicySchema)
    .tags('Security')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffMfaPolicyUpdateContract = mfaPolicyOps
    .create()
    .path('/identity-sso/security/mfa-policy')
    .input((b) => b.body(mfaPolicyUpdateBody))
    .output(mfaPolicySchema)
    .tags('Security')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const identitySsoContract = oc.router({
    providers: {
        list: bffSsoProviderListContract,
        create: bffSsoProviderCreateContract,
        update: bffSsoProviderUpdateContract,
        remove: bffSsoProviderRemoveContract,
        probe: bffSsoProviderProbeContract,
    },
    publicProviders: bffSsoPublicProvidersContract,
    scimTokens: {
        list: bffScimTokenListContract,
        create: bffScimTokenCreateContract,
        revoke: bffScimTokenRevokeContract,
    },
    securityPolicy: {
        get: bffMfaPolicyGetContract,
        update: bffMfaPolicyUpdateContract,
    },
})

export type IdentitySsoContract = typeof identitySsoContract
