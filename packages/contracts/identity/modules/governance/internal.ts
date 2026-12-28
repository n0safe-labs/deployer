import { oc } from '@orpc/contract'
import { openapi } from '@orpc/openapi'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * Peer-only auth-audit governance.
 *
 * Only the `auth_audit` scope is owned by identity here; `platform_audit`,
 * compliance reporting and DSAR remain BFF/global until that host migrates.
 * Every procedure carries a signed system-actor claim and answers with
 * governance facts only — never secrets.
 */

const errors = (e: Parameters<typeof standardDomainErrorContracts>[0]) => [
    ...standardDomainErrorContracts(e),
]

const authAuditScopeSchema = z.literal('auth_audit')

export const identityGovernanceRetentionPolicySchema = z.object({
    enabled: z.boolean(),
    retentionDays: z.number().int(),
})

export const identityGovernanceRetentionPolicyInputSchema = z.object({
    scope: authAuditScopeSchema,
})

export const identityGovernanceLegalHoldRowSchema = z.object({
    id: z.uuid(),
    scope: authAuditScopeSchema,
    actorUserId: z.string().nullable(),
    resourceType: z.string().nullable(),
    resourceId: z.string().nullable(),
    projectId: z.string().nullable(),
    windowFrom: z.coerce.date().nullable(),
    windowTo: z.coerce.date().nullable(),
    reason: z.string(),
    createdBy: z.string(),
    releasedBy: z.string().nullable(),
    releasedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
})

export const identityGovernanceLegalHoldListInputSchema = z.object({
    scope: authAuditScopeSchema,
})

export const identityGovernanceLegalHoldListOutputSchema = z.object({
    holds: z.array(identityGovernanceLegalHoldRowSchema),
})

export const identityGovernanceLegalHoldCreateInputSchema = z
    .object({
        scope: authAuditScopeSchema,
        actorUserId: z.string().trim().min(1).max(300).optional(),
        resourceType: z.string().trim().min(1).max(100).optional(),
        resourceId: z.string().trim().min(1).max(300).optional(),
        projectId: z.string().trim().min(1).max(300).optional(),
        windowFrom: z.iso.datetime().optional(),
        windowTo: z.iso.datetime().optional(),
        reason: z.string().trim().min(1).max(2_000),
        createdBy: z.string().trim().min(1).max(300),
    })
    .refine(
        (input) =>
            input.actorUserId !== undefined ||
            input.resourceId !== undefined ||
            input.projectId !== undefined,
        {
            message:
                'A legal hold must name an actor, a resource id or a project; a blanket hold is not implicit.',
            path: ['actorUserId'],
        }
    )
    .refine(
        (input) =>
            input.windowFrom === undefined ||
            input.windowTo === undefined ||
            new Date(input.windowTo).getTime() >=
                new Date(input.windowFrom).getTime(),
        {
            message: 'windowTo must be at or after windowFrom.',
            path: ['windowTo'],
        }
    )

export const identityGovernanceLegalHoldReleaseInputSchema = z.object({
    id: z.uuid(),
    releasedBy: z.string().trim().min(1).max(300),
    releasedAt: z.iso.datetime(),
})

export const identityGovernanceLegalHoldReleaseOutputSchema = z.object({
    hold: identityGovernanceLegalHoldRowSchema.nullable(),
})

export const identityGovernanceRetentionRunTriggerSchema = z.enum([
    'scheduled',
    'manual',
])

export const identityGovernanceRetentionRunStatusSchema = z.enum([
    'succeeded',
    'failed',
    'partial',
])

export const identityGovernanceRetentionRunInputSchema = z.object({
    trigger: identityGovernanceRetentionRunTriggerSchema,
    status: identityGovernanceRetentionRunStatusSchema,
    cutoff: z.coerce.date().nullable(),
    eligible: z.number().int().nullable(),
    deleted: z.number().int().nullable(),
    blockedByHold: z.number().int().nullable(),
    error: z.string().nullable(),
    startedAt: z.coerce.date(),
    finishedAt: z.coerce.date().nullable(),
})

export const identityGovernanceRetentionRunRowSchema = z.object({
    id: z.number().int(),
    scope: authAuditScopeSchema,
    trigger: identityGovernanceRetentionRunTriggerSchema,
    status: identityGovernanceRetentionRunStatusSchema,
    cutoff: z.coerce.date().nullable(),
    eligible: z.number().int().nullable(),
    deleted: z.number().int().nullable(),
    blockedByHold: z.number().int().nullable(),
    checkpointId: z.number().int().nullable(),
    error: z.string().nullable(),
    startedAt: z.coerce.date(),
    finishedAt: z.coerce.date().nullable(),
})

export const identityGovernanceDsarIdentityReadInputSchema = z.object({
    userId: z.string().min(1).max(300),
    limit: z.number().int().min(1).max(500).default(500),
})

export const identityGovernanceDsarMembershipSchema = z.object({
    organizationId: z.string(),
    organizationName: z.string(),
    role: z.string(),
    joinedAt: z.coerce.date(),
})

export const identityGovernanceDsarGrantSchema = z.object({
    id: z.string(),
    effect: z.enum(['allow', 'deny']),
    roleId: z.string().nullable(),
    roleName: z.string().nullable(),
    permissions: z.unknown(),
    scopeType: z.string(),
    scopeId: z.string().nullable(),
    source: z.string(),
    grantedBy: z.string().nullable(),
    createdAt: z.coerce.date(),
    expiresAt: z.coerce.date().nullable(),
    revokedAt: z.coerce.date().nullable(),
})

export const identityGovernanceAuthAuditRowSchema = z.object({
    id: z.number().int(),
    action: z.string(),
    actorId: z.string().nullable(),
    targetId: z.string().nullable(),
    ip: z.string().nullable(),
    userAgent: z.string().nullable(),
    detail: z.unknown(),
    createdAt: z.coerce.date(),
})

export const identityGovernanceDsarIdentityReadOutputSchema = z.object({
    memberships: z.array(identityGovernanceDsarMembershipSchema),
    grants: z.array(identityGovernanceDsarGrantSchema),
    authAuditRows: z.array(identityGovernanceAuthAuditRowSchema),
    authAuditTruncated: z.boolean(),
})

export const identityGovernanceDsarIdentityOwnershipInputSchema = z.object({
    userId: z.string().min(1).max(300),
})

export const identityGovernanceDsarOwnershipMembershipSchema = z.object({
    organizationId: z.string(),
    organizationName: z.string(),
    role: z.string(),
})

export const identityGovernanceDsarIdentityOwnershipOutputSchema = z.object({
    memberships: z.array(identityGovernanceDsarOwnershipMembershipSchema),
    soleOwnerOf: z.array(z.string()),
})

export const identityGovernanceAuthzGrantCountsOutputSchema = z.object({
    activeAllow: z.number().int().nonnegative(),
    activeDeny: z.number().int().nonnegative(),
})

export const identityGovernanceInternalContract = oc
    .meta(
        openapi({
            tags: ['Identity governance (internal)'],
            prefix: '/internal/identity/governance',
        })
    )
    .router({
        getRetentionPolicy: standard
            .zod(
                identityGovernanceRetentionPolicySchema,
                'identityGovernanceRetentionPolicyGet'
            )
            .create()
            .path('/retention-policy')
            .input((b) =>
                b.body(identityGovernanceRetentionPolicyInputSchema)
            )
            .output(identityGovernanceRetentionPolicySchema.nullable())
            .errors(errors)
            .build(),
        listActiveLegalHolds: standard
            .zod(
                identityGovernanceLegalHoldListOutputSchema,
                'identityGovernanceLegalHoldsActive'
            )
            .create()
            .path('/legal-holds/active')
            .input((b) => b.body(identityGovernanceLegalHoldListInputSchema))
            .output(identityGovernanceLegalHoldListOutputSchema)
            .errors(errors)
            .build(),
        createAuthAuditLegalHold: standard
            .zod(
                identityGovernanceLegalHoldRowSchema,
                'identityGovernanceLegalHoldCreate'
            )
            .create()
            .path('/legal-holds/create')
            .input((b) =>
                b.body(identityGovernanceLegalHoldCreateInputSchema)
            )
            .output(identityGovernanceLegalHoldRowSchema)
            .errors(errors)
            .build(),
        releaseAuthAuditLegalHold: standard
            .zod(
                identityGovernanceLegalHoldReleaseOutputSchema,
                'identityGovernanceLegalHoldRelease'
            )
            .create()
            .path('/legal-holds/release')
            .input((b) =>
                b.body(identityGovernanceLegalHoldReleaseInputSchema)
            )
            .output(identityGovernanceLegalHoldReleaseOutputSchema)
            .errors(errors)
            .build(),
        recordRetentionRun: standard
            .zod(
                identityGovernanceRetentionRunRowSchema,
                'identityGovernanceRetentionRunRecord'
            )
            .create()
            .path('/retention-runs/record')
            .input((b) =>
                b.body(identityGovernanceRetentionRunInputSchema)
            )
            .output(identityGovernanceRetentionRunRowSchema)
            .errors(errors)
            .build(),
        dsarIdentityRead: standard
            .zod(
                identityGovernanceDsarIdentityReadOutputSchema,
                'identityGovernanceDsarIdentityRead'
            )
            .create()
            .path('/dsar/identity-read')
            .input((b) =>
                b.body(identityGovernanceDsarIdentityReadInputSchema)
            )
            .output(identityGovernanceDsarIdentityReadOutputSchema)
            .errors(errors)
            .build(),
        dsarIdentityOwnership: standard
            .zod(
                identityGovernanceDsarIdentityOwnershipOutputSchema,
                'identityGovernanceDsarIdentityOwnership'
            )
            .create()
            .path('/dsar/identity-ownership')
            .input((b) =>
                b.body(identityGovernanceDsarIdentityOwnershipInputSchema)
            )
            .output(identityGovernanceDsarIdentityOwnershipOutputSchema)
            .errors(errors)
            .build(),
        authzGrantCounts: standard
            .zod(
                identityGovernanceAuthzGrantCountsOutputSchema,
                'identityGovernanceAuthzGrantCounts'
            )
            .create()
            .path('/authz/grant-counts')
            .input((b) => b.body(z.object({})))
            .output(identityGovernanceAuthzGrantCountsOutputSchema)
            .errors(errors)
            .build(),
    })

export type IdentityGovernanceInternalContract =
    typeof identityGovernanceInternalContract
