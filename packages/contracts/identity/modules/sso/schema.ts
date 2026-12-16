import z from 'zod/v4'

/** A role/group claim value mapped to a platform role. */
export const ssoRoleMappingSchema = z.object({
    value: z.string().min(1).max(200),
    role: z.string().min(2).max(32),
})

export const ssoProviderKindSchema = z.enum(['oidc', 'oauth2', 'saml'])

/**
 * An email domain is a bare DNS hostname: lowercase labels, at least one dot, no scheme/path/whitespace/leading or
 * trailing dot or hyphen, at most 253 characters. The service validates the same rule before persisting.
 */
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

/**
 * One provider as the admin screen reads it.
 *
 * `clientSecret` and `spPrivateKey` are absent on purpose: they are write-only. `hasClientSecret` and
 * `hasSpPrivateKey` tell the form whether a secret is already stored, so "leave blank to keep the current secret" is
 * an honest control. `spMetadataUrl` and `acsUrl` are derived from the configured public API URL when one exists.
 */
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

/** What the sign-in screen may see: no client id, no endpoint, no secret. */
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
    /** Required on create for OIDC/OAuth2; on update, omitted means "keep the sealed secret". */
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

export type SsoProbeResult = z.output<typeof ssoProbeResultSchema>

/** DNS TXT ownership proof for an email domain routed to SSO. */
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

/** What one auth runtime last loaded from the provider catalogue. */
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

/** A hashed SCIM token, as the admin surface lists it. */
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

/**
 * A SCIM group as the admin surface lists it.
 *
 * Organization-scoped groups carry the organization role ladder; legacy platform-scoped groups carry a platform authz
 * role name. The service enforces which ladder applies to which scope.
 */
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
    /** Narrow to one tenant; omitted lists every scope. */
    organizationId: z.string().min(1).optional(),
})

/** A delivery-ledger entry for the auth-mail outbox. */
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
