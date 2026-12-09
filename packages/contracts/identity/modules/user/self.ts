import z from 'zod/v4'

import { userSchema } from '@deployer/contracts-entities'
import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

import { subscriptionSchema } from '../push/getSubscriptions'

/** One session the caller holds, as they may see it: no token, no secrets. */
export const selfSessionSchema = z.object({
    id: z.string(),
    createdAt: z.coerce.date(),
    expiresAt: z.coerce.date(),
    ipAddress: z.string().nullable(),
    userAgent: z.string().nullable(),
    /** Set when the session is an impersonation; the caller may see that it exists. */
    impersonatedBy: z.string().nullable(),
})

/** One API key the caller holds: metadata only. The key material and its hash never leave the database. */
export const selfApiKeySchema = z.object({
    id: z.string(),
    name: z.string().nullable(),
    createdAt: z.coerce.date(),
    expiresAt: z.coerce.date().nullable(),
    lastUsedAt: z.coerce.date().nullable(),
    enabled: z.boolean(),
})

/**
 * A passkey without its credential material.
 *
 * The public key and credential id are what the authenticator verifies against;
 * they are not returned, so an export cannot become a credential dump. The
 * device kind, sync state and transports are enough to recognise the passkey.
 * Better Auth stores no last-used timestamp for a passkey, so none is invented.
 */
export const selfPasskeySchema = z.object({
    id: z.string(),
    name: z.string().nullable(),
    createdAt: z.coerce.date().nullable(),
    deviceType: z.string().nullable(),
    backedUp: z.boolean(),
    transports: z.array(z.string()),
})

/** One authorization grant the caller holds, including its scope and lifecycle. */
export const selfGrantSchema = z.object({
    roleName: z.string().nullable(),
    permissions: z.array(z.string()).nullable(),
    effect: z.enum(['allow', 'deny']),
    scopeType: z.string(),
    scopeId: z.string().nullable(),
    source: z.string(),
    createdAt: z.coerce.date(),
    expiresAt: z.coerce.date().nullable(),
    revokedAt: z.coerce.date().nullable(),
})

export const selfOrganizationMembershipSchema = z.object({
    organizationId: z.string(),
    organizationName: z.string().nullable(),
    role: z.string(),
    joinedAt: z.coerce.date(),
})

export const selfProjectMembershipSchema = z.object({
    projectId: z.string(),
    projectName: z.string().nullable(),
    role: z.string(),
    invitedAt: z.coerce.date(),
    acceptedAt: z.coerce.date().nullable(),
})

export const selfGroupMembershipSchema = z.object({
    groupId: z.string(),
    groupName: z.string().nullable(),
    role: z.string(),
    createdAt: z.coerce.date(),
})

/** The caller's personal notification routing, or null when they never changed the defaults. */
export const selfNotificationPreferencesSchema = z.object({
    enabled: z.boolean(),
    emailEnabled: z.boolean(),
    eventTypes: z.array(z.string()),
    minSeverity: z.string().nullable(),
    quietHoursEnabled: z.boolean(),
    quietHoursStart: z.string(),
    quietHoursEnd: z.string(),
    quietHoursTimezone: z.string(),
    quietHoursAllowCritical: z.boolean(),
    digestCadence: z.string(),
    digestHour: z.number().int(),
})

/** One audit event that names the caller as the actor or the target. */
export const selfAuditEventSchema = z.object({
    id: z.number(),
    action: z.string(),
    actorId: z.string().nullable(),
    targetId: z.string().nullable(),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    detail: z.record(z.string(), z.unknown()),
    createdAt: z.coerce.date(),
})

const selfExportSchema = z.object({
    exportedAt: z.coerce.date(),
    user: userSchema,
    sessions: z.array(selfSessionSchema),
    apiKeys: z.array(selfApiKeySchema),
    passkeys: z.array(selfPasskeySchema),
    twoFactorEnabled: z.boolean(),
    grants: z.array(selfGrantSchema),
    organizationMemberships: z.array(selfOrganizationMembershipSchema),
    projectMemberships: z.array(selfProjectMembershipSchema),
    groupMemberships: z.array(selfGroupMembershipSchema),
    notificationPreferences: selfNotificationPreferencesSchema.nullable(),
    pushSubscriptions: z.array(subscriptionSchema),
    audit: z.array(selfAuditEventSchema),
    /** True when the audit list is a bounded recent slice, not the whole history. */
    auditTruncated: z.boolean(),
})

export type SelfExport = z.output<typeof selfExportSchema>

const selfOps = standard.zod(selfExportSchema, 'selfExport')

/**
 * Everything the platform holds about the caller, in one document (`AUTH-032`).
 *
 * Deliberately not a capability: it is the caller's OWN data, scoped by the session, so requiring an admin permission
 * would mean only admins could exercise a right every account has. The credential material is absent by construction —
 * there is no field for a password hash, a session token, an API key, a passkey public key or a TOTP secret.
 */
export const selfExportContract = selfOps
    .read()
    .path('/me/export')
    .input(z.object({}))
    .output(selfExportSchema)
    .tags('User')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ─── Owned-resource preflight ────────────────────────────────────────────────

/**
 * How many rows a self-delete would cascade away because the caller owns them.
 *
 * The total is computed from the parts, so a screen never prints a total that disagrees with the counts beside it.
 * A non-zero answer is why deletion refuses until the caller explicitly acknowledges it.
 */
export const selfOwnedResourceCountsSchema = z.object({
    groups: z.number().int().nonnegative(),
    projects: z.number().int().nonnegative(),
    environments: z.number().int().nonnegative(),
    environmentTemplates: z.number().int().nonnegative(),
    environmentVariables: z.number().int().nonnegative(),
    variableTemplates: z.number().int().nonnegative(),
    total: z.number().int().nonnegative(),
})
export type SelfOwnedResourceCounts = z.output<
    typeof selfOwnedResourceCountsSchema
>

const ownedResourcesOps = standard.zod(
    selfOwnedResourceCountsSchema,
    'selfOwnedResources'
)

/** The preflight a self-delete reads. Scoped to the session's user; no id to point at someone else. */
export const selfOwnedResourcesContract = ownedResourcesOps
    .read()
    .path('/me/owned-resources')
    .input(z.object({}))
    .output(selfOwnedResourceCountsSchema)
    .tags('User')
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()
