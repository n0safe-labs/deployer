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

export const ssoProviderKindSchema = z.enum(['oidc', 'oauth2', 'saml'])

const SSO_EMAIL_DOMAIN_RE =
    /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/

export function isValidSsoEmailDomain(value: string): boolean {
    return SSO_EMAIL_DOMAIN_RE.test(value)
}

export const ssoEmailDomainSchema = z
    .string()
    .trim()
    .refine((value) => value === value.toLowerCase(), {
        message: 'email domains must use lowercase labels',
    })
    .refine(isValidSsoEmailDomain, {
        message:
            'a bare lowercase domain is required (for example acme.com; no scheme, path, spaces or leading/trailing hyphen)',
    })

export const ssoEmailDomainsSchema = z
    .array(ssoEmailDomainSchema)
    .max(50)
    .refine((domains) => new Set(domains).size === domains.length, {
        message: 'email domains must not be duplicated',
    })

export const ssoSamlCertificateSchema = z.string().trim().min(1).max(20000)

/** A provider as the admin screen reads it. Secrets are write-only; `has*` flags are the read. */
export const ssoProviderSchema = z.object({
    id: z.uuid(),
    providerId: z
        .string()
        .min(2)
        .max(32)
        .regex(/^[a-z][a-z0-9_-]*$/, 'lowercase slug, starting with a letter'),
    name: z.string().min(2).max(80),
    kind: ssoProviderKindSchema,
    discoveryUrl: z.url().nullable(),
    authorizationUrl: z.url().nullable(),
    tokenUrl: z.url().nullable(),
    userInfoUrl: z.url().nullable(),
    clientId: z.string().max(300).nullable(),
    metadataUrl: z.url().nullable(),
    idpEntityId: z.string().nullable(),
    idpSsoUrl: z.url().nullable(),
    idpSloUrl: z.url().nullable(),
    idpCertificatePem: z.string().nullable(),
    idpCertificates: z.array(z.string()),
    spEntityId: z.string().nullable(),
    spMetadataUrl: z.url().nullable(),
    acsUrl: z.url().nullable(),
    nameIdFormat: z.string().min(1).max(200),
    attributeMapping: z.record(
        z.string().min(1).max(80),
        z.string().min(1).max(200)
    ),
    signRequests: z.boolean(),
    wantAssertionsSigned: z.boolean(),
    wantResponseSigned: z.boolean(),
    scopes: z.array(z.string().min(1).max(100)).max(30),
    emailDomains: z.array(ssoEmailDomainSchema).max(50),
    groupClaim: z.string().min(1).max(80),
    roleMappings: z.array(ssoRoleMappingSchema).max(100),
    defaultRole: z.string().min(2).max(32).nullable(),
    jitProvisioning: z.boolean(),
    enabled: z.boolean(),
    hasClientSecret: z.boolean(),
    hasSpPrivateKey: z.boolean(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type SsoProviderView = z.output<typeof ssoProviderSchema>

/** The public provider picker: no client id, no endpoint, no secret. */
export const ssoPublicProviderSchema = z.object({
    providerId: z.string(),
    name: z.string(),
    kind: ssoProviderKindSchema,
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
    kind: ssoProviderKindSchema.default('oidc'),
    discoveryUrl: z.url().nullable().default(null),
    authorizationUrl: z.url().nullable().default(null),
    tokenUrl: z.url().nullable().default(null),
    userInfoUrl: z.url().nullable().default(null),
    clientId: z.string().min(1).max(300).nullable().default(null),
    /** Required on create for OIDC/OAuth2; omitted on update keeps the sealed secret. */
    clientSecret: z.string().min(1).max(2000).optional(),
    metadataUrl: z.url().nullable().default(null),
    idpEntityId: z.string().min(1).max(500).nullable().default(null),
    idpSsoUrl: z.url().nullable().default(null),
    idpSloUrl: z.url().nullable().default(null),
    idpCertificatePem: ssoSamlCertificateSchema.nullable().default(null),
    idpCertificates: z.array(ssoSamlCertificateSchema).max(10).default([]),
    spEntityId: z.string().min(1).max(500).nullable().default(null),
    nameIdFormat: z
        .string()
        .min(1)
        .max(200)
        .default('urn:oasis:names:tc:SAML:2.0:nameid-format:emailAddress'),
    attributeMapping: z
        .record(z.string().min(1).max(80), z.string().min(1).max(200))
        .default({}),
    signRequests: z.boolean().default(false),
    /** Optional write-only SP private key for signing AuthnRequests. */
    spPrivateKey: z.string().min(1).max(20000).optional(),
    wantAssertionsSigned: z.boolean().default(true),
    wantResponseSigned: z.boolean().default(false),
    scopes: z.array(z.string().min(1).max(100)).max(30).default([]),
    emailDomains: ssoEmailDomainsSchema.default([]),
    groupClaim: z.string().min(1).max(80).default('groups'),
    roleMappings: z.array(ssoRoleMappingSchema).max(100).default([]),
    defaultRole: z.string().min(2).max(32).nullable().default(null),
    jitProvisioning: z.boolean().default(true),
    enabled: z.boolean().default(true),
})

export const ssoProviderCreateBody = providerBody.superRefine((body, ctx) => {
    if (body.kind === 'saml') {
        const hasExplicitConfig =
            body.idpEntityId !== null &&
            body.idpEntityId.trim() !== '' &&
            body.idpSsoUrl !== null &&
            (body.idpCertificatePem !== null || body.idpCertificates.length > 0)
        if (body.metadataUrl === null && !hasExplicitConfig) {
            ctx.addIssue({
                code: 'custom',
                path: ['metadataUrl'],
                message:
                    'a SAML provider needs a metadata URL or IdP entity id, SSO URL and signing certificate',
            })
        }
        if (body.signRequests && body.spPrivateKey === undefined) {
            ctx.addIssue({
                code: 'custom',
                path: ['spPrivateKey'],
                message:
                    'signing AuthnRequests requires a private key for this provider',
            })
        }
        if (!body.wantAssertionsSigned && !body.wantResponseSigned) {
            ctx.addIssue({
                code: 'custom',
                path: ['wantAssertionsSigned'],
                message:
                    'a SAML provider must require a signed assertion or a signed response',
            })
        }
    } else {
        if (body.clientId === null || body.clientId.trim() === '') {
            ctx.addIssue({
                code: 'custom',
                path: ['clientId'],
                message:
                    'a client id is required for OIDC and OAuth 2.0 providers',
            })
        }
        if (body.clientSecret === undefined) {
            ctx.addIssue({
                code: 'custom',
                path: ['clientSecret'],
                message: 'a client secret is required when creating a provider',
            })
        }
        if (
            body.discoveryUrl === null &&
            (body.authorizationUrl === null ||
                body.authorizationUrl === '' ||
                body.tokenUrl === null ||
                body.tokenUrl === '')
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['discoveryUrl'],
                message:
                    'a provider needs a discovery URL or both authorization and token URLs',
            })
        }
    }
})

export const ssoProviderUpdateBody = providerBody
    .omit({ providerId: true, clientSecret: true, spPrivateKey: true })
    .partial()
    .extend({
        clientSecret: z.string().min(1).max(2000).optional(),
        spPrivateKey: z.string().min(1).max(20000).optional(),
    })

export const ssoProviderProbeBody = z
    .object({
        kind: ssoProviderKindSchema.optional(),
        discoveryUrl: z.url().optional(),
        metadataUrl: z.url().optional(),
    })
    .superRefine((body, ctx) => {
        const kind =
            body.kind ?? (body.metadataUrl !== undefined ? 'saml' : 'oidc')
        if (kind === 'saml') {
            if (body.metadataUrl === undefined) {
                ctx.addIssue({
                    code: 'custom',
                    path: ['metadataUrl'],
                    message: 'a SAML metadata URL is required for the probe',
                })
            }
        } else if (body.discoveryUrl === undefined) {
            ctx.addIssue({
                code: 'custom',
                path: ['discoveryUrl'],
                message: 'a discovery URL is required for the probe',
            })
        }
    })

export const ssoSamlMetadataProbeSchema = z.object({
    entityId: z.string(),
    ssoUrl: z.string(),
    sloUrl: z.string().nullable(),
    certificatePem: z.string().nullable(),
    certificates: z.array(z.string()),
    nameIdFormats: z.array(z.string()),
})

export const ssoProbeResultSchema = z.object({
    kind: ssoProviderKindSchema,
    issuer: z.string().nullable(),
    authorizationEndpoint: z.string().nullable(),
    tokenEndpoint: z.string().nullable(),
    userInfoEndpoint: z.string().nullable(),
    supportsIdToken: z.boolean(),
    metadata: ssoSamlMetadataProbeSchema.nullable(),
})

export type SsoProbeResultView = z.output<typeof ssoProbeResultSchema>

export const ssoDomainVerificationSchema = z.object({
    id: z.uuid(),
    domain: z.string(),
    providerId: z.uuid().nullable(),
    verificationToken: z.string(),
    recordName: z.string(),
    status: z.enum(['pending', 'verified', 'failed']),
    attempts: z.number().int(),
    lastError: z.string().nullable(),
    lastCheckedAt: z.coerce.date().nullable(),
    verifiedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type SsoDomainVerificationView = z.output<
    typeof ssoDomainVerificationSchema
>

export const ssoDomainChallengeCreateBody = z.object({
    domain: ssoEmailDomainSchema,
})

export const ssoDomainVerifyBody = z.object({
    id: z.uuid(),
})

export const ssoRuntimeStateSchema = z.object({
    id: z.uuid(),
    runtimeId: z.string(),
    service: z.string(),
    nodeId: z.string().nullable(),
    loadedRevision: z.number().int(),
    loadedProviderIds: z.array(z.string()),
    status: z.enum(['loaded', 'reloading', 'failed', 'pending_restart']),
    lastError: z.string().nullable(),
    loadedAt: z.coerce.date().nullable(),
    updatedAt: z.coerce.date(),
})

export type SsoRuntimeStateView = z.output<typeof ssoRuntimeStateSchema>

export const ssoRuntimeStatusSchema = z.object({
    revision: z.number().int(),
    loadedRevision: z.number().int(),
    status: z.enum(['current', 'pending_restart', 'reload_failed']),
    restartRequired: z.boolean(),
    pendingProviderIds: z.array(z.string()),
    runtimes: z.array(ssoRuntimeStateSchema),
    lastError: z.string().nullable(),
})

export type SsoRuntimeStatusView = z.output<typeof ssoRuntimeStatusSchema>

export const ssoReloadResultSchema = z.object({
    reloaded: z.boolean(),
    status: z.enum(['loaded', 'pending_restart']),
    reason: z.literal('restart_required').nullable(),
    revision: z.number().int(),
    loadedRevision: z.number().int(),
    pendingProviderIds: z.array(z.string()),
    runtimes: z.array(ssoRuntimeStateSchema),
    lastError: z.string().nullable(),
})

export type SsoReloadResultView = z.output<typeof ssoReloadResultSchema>

export const scimTokenSchema = z.object({
    id: z.uuid(),
    name: z.string(),
    organizationId: z.string().nullable(),
    createdAt: z.coerce.date(),
    lastUsedAt: z.coerce.date().nullable(),
    revokedAt: z.coerce.date().nullable(),
    active: z.boolean(),
})

export type ScimTokenView = z.output<typeof scimTokenSchema>

export const scimTokenCreateBody = z.object({
    name: z.string().min(2).max(80),
    /** Optional tenant scope; omitted/null mints a legacy platform-scoped token. */
    organizationId: z.string().min(1).nullable().optional(),
})

/** The role ladder an organization-scoped SCIM group may grant. */
export const scimGroupOrganizationRoleSchema = z.enum([
    'owner',
    'admin',
    'member',
    'viewer',
])

export type ScimGroupOrganizationRole = z.output<
    typeof scimGroupOrganizationRoleSchema
>

/** A SCIM group as the admin screen lists it. */
export const scimGroupSchema = z.object({
    id: z.uuid(),
    organizationId: z.string().nullable(),
    displayName: z.string(),
    externalId: z.string().nullable(),
    role: z.string().nullable(),
    memberCount: z.number().int().nonnegative(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
})

export type ScimGroupView = z.output<typeof scimGroupSchema>

export const scimGroupSetRoleBody = z.object({
    role: z.string().min(1).nullable(),
})

export const scimGroupListQuerySchema = z.object({
    organizationId: z.string().min(1).optional(),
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

export type MfaPolicyUpdateInput = z.input<typeof mfaPolicyUpdateBody>

/** One organization's policy view: the platform floor, the organization override and the effective merge. */
export const organizationMfaPolicyViewSchema = z.object({
    organizationId: z.string().min(1),
    platform: mfaPolicySchema.nullable(),
    organization: mfaPolicySchema.nullable(),
    effective: mfaPolicySchema,
})

export type OrganizationMfaPolicyView = z.output<
    typeof organizationMfaPolicyViewSchema
>

export const organizationMfaPolicyParamsSchema = z.object({
    organizationId: z.string().min(1).max(128),
})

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
            revision: z.number().int(),
            status: ssoRuntimeStatusSchema,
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
    .input((b) => b.body(ssoProviderProbeBody))
    .output(ssoProbeResultSchema)
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSsoProviderStatusContract = providerOps
    .list()
    .path('/identity-sso/providers/status')
    .input(z.object({}).optional())
    .output(ssoRuntimeStatusSchema)
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSsoProviderReloadContract = providerOps
    .create()
    .path('/identity-sso/providers/reload')
    .input((b) => b.body(z.object({}).optional()))
    .output(ssoReloadResultSchema)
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

const domainOps = standard.zod(
    ssoDomainVerificationSchema,
    'ssoDomainVerification'
)

export const bffSsoDomainListContract = domainOps
    .list()
    .path('/identity-sso/domains')
    .input(z.object({}).optional())
    .output(z.object({ items: z.array(ssoDomainVerificationSchema) }))
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSsoDomainChallengeContract = domainOps
    .create()
    .path('/identity-sso/domains')
    .input((b) => b.body(ssoDomainChallengeCreateBody))
    .output(ssoDomainVerificationSchema)
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSsoDomainVerifyContract = domainOps
    .create()
    .path('/identity-sso/domains/verify')
    .input((b) => b.body(ssoDomainVerifyBody))
    .output(ssoDomainVerificationSchema)
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffSsoDomainRemoveContract = domainOps
    .delete()
    .path('/identity-sso/domains/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(z.object({ deleted: z.literal(true) }))
    .tags('SSO')
    .errors((e) => [...standardDomainErrorContracts(e)])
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

const groupOps = standard.zod(scimGroupSchema, 'scimGroup')

export const bffScimGroupListContract = groupOps
    .list()
    .path('/identity-sso/scim-groups')
    .input((b) => b.query(scimGroupListQuerySchema))
    .output(z.object({ items: z.array(scimGroupSchema) }))
    .tags('SCIM')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffScimGroupSetRoleContract = groupOps
    .patch()
    .path('/identity-sso/scim-groups/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(scimGroupSetRoleBody)
    )
    .output(scimGroupSchema)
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

const organizationMfaPolicyOps = standard.zod(
    organizationMfaPolicyViewSchema,
    'organizationMfaPolicy'
)

export const bffOrganizationMfaPolicyGetContract = organizationMfaPolicyOps
    .read()
    .path('/identity-sso/security/organizations/{organizationId}/mfa-policy')
    .input((b) => b.params(organizationMfaPolicyParamsSchema))
    .output(organizationMfaPolicyViewSchema)
    .tags('Security')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffOrganizationMfaPolicyUpdateContract = organizationMfaPolicyOps
    .create()
    .path('/identity-sso/security/organizations/{organizationId}/mfa-policy')
    .input((b) =>
        b.params(organizationMfaPolicyParamsSchema).body(mfaPolicyUpdateBody)
    )
    .output(organizationMfaPolicyViewSchema)
    .tags('Security')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const bffOrganizationMfaPolicyClearContract = organizationMfaPolicyOps
    .delete()
    .path('/identity-sso/security/organizations/{organizationId}/mfa-policy')
    .input((b) => b.params(organizationMfaPolicyParamsSchema))
    .output(organizationMfaPolicyViewSchema)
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
        status: bffSsoProviderStatusContract,
        reload: bffSsoProviderReloadContract,
    },
    domains: {
        list: bffSsoDomainListContract,
        createChallenge: bffSsoDomainChallengeContract,
        verify: bffSsoDomainVerifyContract,
        remove: bffSsoDomainRemoveContract,
    },
    publicProviders: bffSsoPublicProvidersContract,
    scimTokens: {
        list: bffScimTokenListContract,
        create: bffScimTokenCreateContract,
        revoke: bffScimTokenRevokeContract,
    },
    scimGroups: {
        list: bffScimGroupListContract,
        setRole: bffScimGroupSetRoleContract,
    },
    securityPolicy: {
        get: bffMfaPolicyGetContract,
        update: bffMfaPolicyUpdateContract,
        getOrganization: bffOrganizationMfaPolicyGetContract,
        updateOrganization: bffOrganizationMfaPolicyUpdateContract,
        clearOrganization: bffOrganizationMfaPolicyClearContract,
    },
})

export type IdentitySsoContract = typeof identitySsoContract
