import z from 'zod/v4'

/** A role/group claim value mapped to a platform role. */
export const ssoRoleMappingSchema = z.object({
    value: z.string().min(1).max(200),
    role: z.string().min(2).max(32),
})

/**
 * One provider as the admin screen reads it.
 *
 * `clientSecret` is absent on purpose: it is write-only. `hasClientSecret` tells the form whether a secret is already
 * stored, so "leave blank to keep the current secret" is an honest control.
 */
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

/** What the sign-in screen may see: no client id, no endpoint, no secret. */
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
    /** Required on create; on update, omitted means "keep the sealed secret". */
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

/** A hashed SCIM token, as the admin surface lists it. */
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
