import { oc } from '@orpc/contract'
import z from 'zod/v4'

import { standard, standardDomainErrorContracts } from '@deployer/orpc-utils'

/**
 * H10 F2 — access-review reminder delivery and reviewer access.
 *
 * Additive surface beside the existing `/access/review/*` procedures:
 * - reminder settings are organization-scoped and admin managed;
 * - reviewer assignments are campaign-scoped bearer credentials returned once
 *   (only the SHA-256 hash is stored and listed rows never carry a token);
 * - the reviewer-access routes are public credential routes keyed by the
 *   assignment token, with campaign/item binding enforced server-side.
 *
 * Every exported symbol is prefixed `accessReviewExtension` so the module can
 * be re-exported by the BFF barrel without collisions.
 */

export const ACCESS_REVIEW_REMINDER_CADENCE_HOURS_MIN = 1
export const ACCESS_REVIEW_REMINDER_CADENCE_HOURS_MAX = 168
export const ACCESS_REVIEW_REMINDER_MAX_PER_CAMPAIGN_MIN = 1
export const ACCESS_REVIEW_REMINDER_MAX_PER_CAMPAIGN_MAX = 20

export const ACCESS_REVIEW_REVIEWER_TTL_HOURS_MIN = 24
export const ACCESS_REVIEW_REVIEWER_TTL_HOURS_MAX = 168
export const ACCESS_REVIEW_REVIEWER_TTL_HOURS_DEFAULT = 48

export const accessReviewExtensionReminderSettingsSchema = z.object({
    organizationId: z.string().min(1),
    enabled: z.boolean(),
    cadenceHours: z
        .number()
        .int()
        .min(ACCESS_REVIEW_REMINDER_CADENCE_HOURS_MIN)
        .max(ACCESS_REVIEW_REMINDER_CADENCE_HOURS_MAX),
    maxRemindersPerCampaign: z
        .number()
        .int()
        .min(ACCESS_REVIEW_REMINDER_MAX_PER_CAMPAIGN_MIN)
        .max(ACCESS_REVIEW_REMINDER_MAX_PER_CAMPAIGN_MAX),
    /** `false` when no row exists yet and the defaults are being reported. */
    configured: z.boolean(),
    updatedBy: z.string().nullable(),
    updatedAt: z.iso.datetime().nullable(),
})
export type AccessReviewExtensionReminderSettings = z.output<
    typeof accessReviewExtensionReminderSettingsSchema
>

export const accessReviewExtensionReminderSettingsUpdateSchema = z
    .object({
        enabled: z.boolean(),
        cadenceHours: z
            .number()
            .int()
            .min(ACCESS_REVIEW_REMINDER_CADENCE_HOURS_MIN)
            .max(ACCESS_REVIEW_REMINDER_CADENCE_HOURS_MAX),
        maxRemindersPerCampaign: z
            .number()
            .int()
            .min(ACCESS_REVIEW_REMINDER_MAX_PER_CAMPAIGN_MIN)
            .max(ACCESS_REVIEW_REMINDER_MAX_PER_CAMPAIGN_MAX),
    })
    .strict()
export type AccessReviewExtensionReminderSettingsUpdate = z.output<
    typeof accessReviewExtensionReminderSettingsUpdateSchema
>

export const accessReviewExtensionAssignmentStatusSchema = z.enum([
    'active',
    'expired',
    'revoked',
])
export type AccessReviewExtensionAssignmentStatus = z.output<
    typeof accessReviewExtensionAssignmentStatusSchema
>

/** Redacted assignment row: no token and no token hash ever appear here. */
export const accessReviewExtensionAssignmentSchema = z.object({
    id: z.string(),
    campaignId: z.string(),
    reviewerUserId: z.string(),
    expiresAt: z.iso.datetime(),
    revokedAt: z.iso.datetime().nullable(),
    revokedBy: z.string().nullable(),
    createdBy: z.string(),
    createdAt: z.iso.datetime(),
    status: accessReviewExtensionAssignmentStatusSchema,
})
export type AccessReviewExtensionAssignment = z.output<
    typeof accessReviewExtensionAssignmentSchema
>

export const accessReviewExtensionAssignmentsSchema = z.object({
    items: z.array(accessReviewExtensionAssignmentSchema),
})
export type AccessReviewExtensionAssignments = z.output<
    typeof accessReviewExtensionAssignmentsSchema
>

export const accessReviewExtensionAssignmentCreateSchema = z
    .object({
        reviewerUserId: z.string().trim().min(1).max(128),
        expiresInHours: z
            .number()
            .int()
            .min(ACCESS_REVIEW_REVIEWER_TTL_HOURS_MIN)
            .max(ACCESS_REVIEW_REVIEWER_TTL_HOURS_MAX)
            .default(ACCESS_REVIEW_REVIEWER_TTL_HOURS_DEFAULT),
    })
    .strict()
export type AccessReviewExtensionAssignmentCreate = z.input<
    typeof accessReviewExtensionAssignmentCreateSchema
>

export const accessReviewExtensionAssignmentCreatedSchema = z.object({
    assignment: accessReviewExtensionAssignmentSchema,
    /** Plaintext bearer token, returned once on create and never stored. */
    token: z.string().min(20).max(512),
})
export type AccessReviewExtensionAssignmentCreated = z.output<
    typeof accessReviewExtensionAssignmentCreatedSchema
>

export const accessReviewExtensionDecisionSchema = z.enum([
    'keep',
    'revoke',
    'flag',
])
export type AccessReviewExtensionDecision = z.output<
    typeof accessReviewExtensionDecisionSchema
>

export const accessReviewExtensionCountsSchema = z.object({
    total: z.number().int().nonnegative(),
    decided: z.number().int().nonnegative(),
    keep: z.number().int().nonnegative(),
    revoke: z.number().int().nonnegative(),
    flag: z.number().int().nonnegative(),
    undecided: z.number().int().nonnegative(),
    applied: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
})
export type AccessReviewExtensionCounts = z.output<
    typeof accessReviewExtensionCountsSchema
>

/** Campaign summary without tenant ids or other reviewers' account details. */
export const accessReviewExtensionReviewerCampaignSchema = z.object({
    id: z.string(),
    name: z.string(),
    scope: z.enum(['organization', 'project', 'role']),
    projectId: z.string().nullable(),
    roleId: z.string().nullable(),
    roleName: z.string().nullable(),
    status: z.enum(['draft', 'active', 'completed', 'cancelled']),
    recurrence: z.enum(['none', 'monthly', 'quarterly', 'annual']),
    dueAt: z.iso.datetime().nullable(),
    startedAt: z.iso.datetime().nullable(),
    completedAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    overdue: z.boolean(),
    counts: accessReviewExtensionCountsSchema,
})
export type AccessReviewExtensionReviewerCampaign = z.output<
    typeof accessReviewExtensionReviewerCampaignSchema
>

/**
 * One frozen item as the token reviewer sees it: the grant facts needed to
 * decide, without `grantRef`, organization ids, subject user id or subject email.
 */
export const accessReviewExtensionReviewerItemSchema = z.object({
    id: z.string(),
    campaignId: z.string(),
    subjectLabel: z.string(),
    grantKind: z.enum([
        'organization_member',
        'role_grant',
        'platform_role',
        'project_collaborator',
        'group_grant',
    ]),
    role: z.string(),
    roleLabel: z.string().nullable(),
    scope: z
        .enum([
            'organization',
            'platform',
            'project',
            'group',
            'environment',
            'service',
        ])
        .nullable(),
    scopeId: z.string().nullable(),
    groupName: z.string().nullable(),
    effect: z.enum(['allow', 'deny']).nullable(),
    source: z.string().nullable(),
    lastUsedAt: z.iso.datetime().nullable(),
    revocable: z.boolean(),
    revokeBlockedReason: z.string().nullable(),
    decision: accessReviewExtensionDecisionSchema.nullable(),
    decidedBy: z.string().nullable(),
    decidedAt: z.iso.datetime().nullable(),
    note: z.string().nullable(),
    appliedAt: z.iso.datetime().nullable(),
    applyError: z.string().nullable(),
    createdAt: z.iso.datetime(),
    /** True when the item subject is this reviewer: four-eyes self-review guard. */
    selfReviewBlocked: z.boolean(),
})
export type AccessReviewExtensionReviewerItem = z.output<
    typeof accessReviewExtensionReviewerItemSchema
>

export const accessReviewExtensionReviewerSchema = z.object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
})
export type AccessReviewExtensionReviewer = z.output<
    typeof accessReviewExtensionReviewerSchema
>

export const accessReviewExtensionLockReasonSchema = z.enum([
    'campaign_not_active',
    'due_passed',
])
export type AccessReviewExtensionLockReason = z.output<
    typeof accessReviewExtensionLockReasonSchema
>

export const accessReviewExtensionReviewerSessionSchema = z.object({
    assignmentId: z.string(),
    expiresAt: z.iso.datetime(),
    reviewer: accessReviewExtensionReviewerSchema,
    campaign: accessReviewExtensionReviewerCampaignSchema,
    items: z.array(accessReviewExtensionReviewerItemSchema),
    locked: z.boolean(),
    lockReason: accessReviewExtensionLockReasonSchema.nullable(),
})
export type AccessReviewExtensionReviewerSession = z.output<
    typeof accessReviewExtensionReviewerSessionSchema
>

export const accessReviewExtensionReviewerTokenSchema = z
    .object({
        token: z.string().trim().min(16).max(512),
    })
    .strict()
export type AccessReviewExtensionReviewerToken = z.output<
    typeof accessReviewExtensionReviewerTokenSchema
>

export const accessReviewExtensionReviewerDecisionBodySchema = z
    .object({
        token: z.string().trim().min(16).max(512),
        decision: accessReviewExtensionDecisionSchema,
        note: z.string().trim().max(500).nullable().optional(),
    })
    .strict()
export type AccessReviewExtensionReviewerDecisionBody = z.input<
    typeof accessReviewExtensionReviewerDecisionBodySchema
>

const reviewSettingsOps = standard.zod(
    accessReviewExtensionReminderSettingsSchema,
    'accessReviewExtensionReminderSettings'
)
const assignmentOps = standard.zod(
    accessReviewExtensionAssignmentSchema,
    'accessReviewExtensionAssignment'
)
const assignmentListOps = standard.zod(
    accessReviewExtensionAssignmentsSchema,
    'accessReviewExtensionAssignments'
)
const assignmentCreatedOps = standard.zod(
    accessReviewExtensionAssignmentCreatedSchema,
    'accessReviewExtensionAssignmentCreated'
)
const sessionOps = standard.zod(
    accessReviewExtensionReviewerSessionSchema,
    'accessReviewExtensionReviewerSession'
)
const reviewerItemOps = standard.zod(
    accessReviewExtensionReviewerItemSchema,
    'accessReviewExtensionReviewerItem'
)

const extensionErrors = (
    e: Parameters<typeof standardDomainErrorContracts>[0]
) => [...standardDomainErrorContracts(e)]

const campaignParams = z.object({ id: z.uuid() })
const assignmentParams = z.object({
    id: z.uuid(),
    assignmentId: z.uuid(),
})
const reviewerDecisionParams = z.object({
    id: z.uuid(),
    itemId: z.uuid(),
})

/** GET the active organization's persisted reminder settings (or effective defaults). */
export const accessReviewExtensionReminderSettingsGetContract =
    reviewSettingsOps
        .read()
        .path('/access/review-reminder-settings')
        .input((b) => b.query(z.object({})))
        .output(accessReviewExtensionReminderSettingsSchema)
        .tags('Access review')
        .errors(extensionErrors)
        .build()

/** PUT the active organization's reminder settings; requires platform admin + audit:export. */
export const accessReviewExtensionReminderSettingsUpdateContract =
    reviewSettingsOps
        .update()
        .method('PUT')
        .path('/access/review-reminder-settings')
        .input((b) => b.body(accessReviewExtensionReminderSettingsUpdateSchema))
        .output(accessReviewExtensionReminderSettingsSchema)
        .tags('Access review')
        .errors(extensionErrors)
        .build()

/** List a campaign's reviewer assignments (redacted; never returns tokens). */
export const accessReviewExtensionAssignmentsListContract = assignmentListOps
    .list()
    .path('/access/review/{id}/assignments')
    .input((b) => b.params(campaignParams))
    .output(accessReviewExtensionAssignmentsSchema)
    .tags('Access review')
    .errors(extensionErrors)
    .build()

/** Create a reviewer assignment for a named, live-capable reviewer; returns token once. */
export const accessReviewExtensionAssignmentCreateContract =
    assignmentCreatedOps
        .create()
        .path('/access/review/{id}/assignments')
        .input((b) =>
            b
                .params(campaignParams)
                .body(accessReviewExtensionAssignmentCreateSchema)
        )
        .output(accessReviewExtensionAssignmentCreatedSchema)
        .tags('Access review')
        .errors(extensionErrors)
        .build()

/** Revoke one reviewer assignment immediately. */
export const accessReviewExtensionAssignmentRevokeContract = assignmentOps
    .update({ idFieldName: 'assignmentId', idSchema: z.uuid() })
    .method('POST')
    .path('/access/review/{id}/assignments/{assignmentId}/revoke')
    .input((b) => b.params(assignmentParams))
    .output(accessReviewExtensionAssignmentSchema)
    .tags('Access review')
    .errors(extensionErrors)
    .build()

/**
 * PUBLIC credential route: trade an assignment token for the assigned campaign
 * and its redacted items. Invalid tokens get one generic refusal; a valid token
 * that is revoked or expired gets its explicit typed refusal.
 */
export const accessReviewExtensionReviewerSessionContract = sessionOps
    .create()
    .path('/access/reviewer-access/session')
    .input((b) => b.body(accessReviewExtensionReviewerTokenSchema))
    .output(accessReviewExtensionReviewerSessionSchema)
    .tags('Access review')
    .errors(extensionErrors)
    .build()

/** PUBLIC credential route: decide one item inside the token's bound campaign. */
export const accessReviewExtensionReviewerDecisionContract = reviewerItemOps
    .update({ idFieldName: 'itemId', idSchema: z.uuid() })
    .method('POST')
    .path('/access/reviewer-access/campaigns/{id}/items/{itemId}/decision')
    .input((b) =>
        b
            .params(reviewerDecisionParams)
            .body(accessReviewExtensionReviewerDecisionBodySchema)
    )
    .output(accessReviewExtensionReviewerItemSchema)
    .tags('Access review')
    .errors(extensionErrors)
    .build()

export const accessReviewExtensionContract = oc.router({
    reminderSettings: oc.router({
        get: accessReviewExtensionReminderSettingsGetContract,
        update: accessReviewExtensionReminderSettingsUpdateContract,
    }),
    assignments: oc.router({
        list: accessReviewExtensionAssignmentsListContract,
        create: accessReviewExtensionAssignmentCreateContract,
        revoke: accessReviewExtensionAssignmentRevokeContract,
    }),
    reviewerAccess: oc.router({
        session: accessReviewExtensionReviewerSessionContract,
        decide: accessReviewExtensionReviewerDecisionContract,
    }),
})
export type AccessReviewExtensionContract = typeof accessReviewExtensionContract
