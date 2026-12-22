import { oc } from '@orpc/contract'
import z from 'zod/v4'

import {
    standard,
    standardDomainErrorContracts,
    standardDomainErrorPayloadSchema,
} from '@deployer/orpc-utils'
import type { ErrorDefinitionBuilder } from '@deployer/orpc-utils'

/**
 * Feature flags — persisted typed decisions, scoped to the platform, a project,
 * an environment or a service.
 *
 * ── WHY THE EVALUATION IS A PROCEDURE, NOT A CLIENT-SIDE LOOKUP ─────────────
 * The scope ranking (service > environment > project > platform), the kill
 * switch, the kind check and the rollout bucket are server rules. A screen that
 * re-derived them would eventually disagree with the runtime SDK that uses the
 * same pure `evaluateFeatureFlag`; `evaluate` is the one honest answer, and the
 * caller must pass its own fallback so the server never invents a default.
 *
 * ── WHY `list` HAS NO TOTAL ─────────────────────────────────────────────────
 * This is one tenant's configured flags, not a paged ledger. `generatedAt` says
 * when the snapshot was read; a fake total would be a number nobody counted.
 *
 * Every exported symbol is prefixed `featureFlag…`: the BFF barrel re-exports
 * every module with `export *`.
 */

export const featureFlagKindSchema = z.enum([
    'boolean',
    'string',
    'number',
    'json',
])
export type FeatureFlagKind = z.output<typeof featureFlagKindSchema>

export const featureFlagScopeKindSchema = z.enum([
    'platform',
    'project',
    'environment',
    'service',
])
export type FeatureFlagScopeKind = z.output<typeof featureFlagScopeKindSchema>

/**
 * A stored value. `null` is excluded on purpose: absence is not a flag value,
 * and a consumer must always be given a real value or its explicit fallback.
 */
export const featureFlagValueSchema = z.union([
    z.boolean(),
    z.string(),
    z.number(),
    z.array(z.unknown()),
    z.record(z.string(), z.unknown()),
])
export type FeatureFlagValue = z.output<typeof featureFlagValueSchema>

export const featureFlagKeySchema = z
    .string()
    .regex(
        /^[a-z0-9][a-z0-9._-]{0,119}$/,
        'Use lowercase letters, digits, dots, dashes or underscores (1–120 characters, starting with a letter or digit).'
    )
export type FeatureFlagKey = z.output<typeof featureFlagKeySchema>

/** The current row as a screen reads it. */
export const featureFlagSchema = z.object({
    id: z.uuid(),
    key: featureFlagKeySchema,
    name: z.string(),
    description: z.string(),
    kind: featureFlagKindSchema,
    value: featureFlagValueSchema,
    enabled: z.boolean(),
    scopeKind: featureFlagScopeKindSchema,
    /** `'platform'` or the scoped row id as text. */
    scopeRef: z.string(),
    projectId: z.uuid().nullable(),
    environmentId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    priority: z.number().int(),
    rolloutPercentage: z.number().int().min(0).max(100),
    /** The version a write must name; a stale write is refused. */
    rowVersion: z.number().int().positive(),
    createdBy: z.string().nullable(),
    updatedBy: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type FeatureFlag = z.output<typeof featureFlagSchema>

export const featureFlagListQuerySchema = z.object({
    scopeKind: featureFlagScopeKindSchema.optional(),
    projectId: z.uuid().optional(),
    environmentId: z.uuid().optional(),
    serviceId: z.uuid().optional(),
})
export type FeatureFlagListQuery = z.output<typeof featureFlagListQuerySchema>

export const featureFlagListSchema = z.object({
    items: z.array(featureFlagSchema),
    generatedAt: z.iso.datetime(),
})
export type FeatureFlagList = z.output<typeof featureFlagListSchema>

/**
 * A create body. `scopeRef` is derived by the server from the scope kind and the
 * one target id, so a client cannot store a ref that disagrees with the row.
 */
export const featureFlagCreateSchema = z
    .object({
        key: featureFlagKeySchema,
        name: z.string().trim().min(1).max(200),
        description: z.string().max(4000).default(''),
        kind: featureFlagKindSchema,
        value: featureFlagValueSchema,
        enabled: z.boolean().default(true),
        scopeKind: featureFlagScopeKindSchema.default('platform'),
        projectId: z.uuid().nullable().default(null),
        environmentId: z.uuid().nullable().default(null),
        serviceId: z.uuid().nullable().default(null),
        priority: z.number().int().default(0),
        rolloutPercentage: z.number().int().min(0).max(100).default(100),
        /** Optional audit note recorded with the created event. */
        note: z.string().trim().max(500).optional(),
    })
    .superRefine(featureFlagScopeRefinement)
    .superRefine(featureFlagValueKindRefinement)
export type FeatureFlagCreate = z.output<typeof featureFlagCreateSchema>

/**
 * A partial write. `rowVersion` is required: two operators editing one flag is
 * normal, and the second save must be a visible conflict, never a silent
 * overwrite. `key` is immutable so the audit trail keeps naming one flag.
 */
export const featureFlagUpdateSchema = z
    .object({
        name: z.string().trim().min(1).max(200).optional(),
        description: z.string().max(4000).optional(),
        kind: featureFlagKindSchema.optional(),
        value: featureFlagValueSchema.optional(),
        enabled: z.boolean().optional(),
        scopeKind: featureFlagScopeKindSchema.optional(),
        projectId: z.uuid().nullable().optional(),
        environmentId: z.uuid().nullable().optional(),
        serviceId: z.uuid().nullable().optional(),
        priority: z.number().int().optional(),
        rolloutPercentage: z.number().int().min(0).max(100).optional(),
        rowVersion: z.number().int().positive(),
        /** Optional audit note recorded with the update event. */
        note: z.string().trim().max(500).optional(),
    })
    .superRefine((value, context) => {
        // A changed scope must name its target in the same body. The server merges
        // the rest with the stored row; validating the merged row is its job.
        if (value.scopeKind === undefined) return
        featureFlagScopeRefinement(
            {
                scopeKind: value.scopeKind,
                projectId: value.projectId ?? null,
                environmentId: value.environmentId ?? null,
                serviceId: value.serviceId ?? null,
            },
            context
        )
        if (value.kind !== undefined && value.value !== undefined) {
            featureFlagValueKindRefinement(
                { kind: value.kind, value: value.value },
                context
            )
        }
    })
export type FeatureFlagUpdate = z.output<typeof featureFlagUpdateSchema>

export const featureFlagDeleteQuerySchema = z.object({
    rowVersion: z.coerce.number().int().positive(),
    note: z.string().trim().max(500).optional(),
})
export type FeatureFlagDeleteQuery = z.output<
    typeof featureFlagDeleteQuerySchema
>

export const featureFlagDeleteResultSchema = z.object({
    deleted: z.literal(true),
})
export type FeatureFlagDeleteResult = z.output<
    typeof featureFlagDeleteResultSchema
>

/** What someone is evaluating a flag in. `subjectId` is only used for rollouts. */
export const featureFlagEvaluationContextSchema = z.object({
    projectId: z.uuid().optional(),
    environmentId: z.uuid().optional(),
    serviceId: z.uuid().optional(),
    subjectId: z.string().trim().min(1).max(200).optional(),
})
export type FeatureFlagEvaluationContext = z.output<
    typeof featureFlagEvaluationContextSchema
>

export const featureFlagEvaluationSourceSchema = z.enum(['flag', 'fallback'])
export type FeatureFlagEvaluationSource = z.output<
    typeof featureFlagEvaluationSourceSchema
>

export const featureFlagEvaluationReasonSchema = z.enum([
    'matched',
    'rollout_excluded',
    'unknown',
    'disabled',
    'kind_mismatch',
])
export type FeatureFlagEvaluationReason = z.output<
    typeof featureFlagEvaluationReasonSchema
>

export const featureFlagEvaluateSchema = z.object({
    key: featureFlagKeySchema,
    context: featureFlagEvaluationContextSchema,
    /**
     * The caller's explicit fallback. The server returns this untouched on every
     * refusal (unknown, disabled, kind mismatch, rollout exclusion) and never
     * invents a value of its own.
     */
    fallback: featureFlagValueSchema,
})
export type FeatureFlagEvaluateInput = z.output<
    typeof featureFlagEvaluateSchema
>

/** Mirrors the pure SDK evaluation in `@deployer/schema`. */
export const featureFlagEvaluationSchema = z.object({
    key: z.string(),
    value: featureFlagValueSchema,
    kind: featureFlagKindSchema,
    source: featureFlagEvaluationSourceSchema,
    reason: featureFlagEvaluationReasonSchema,
    flagId: z.uuid().nullable(),
    scopeKind: featureFlagScopeKindSchema.nullable(),
})
export type FeatureFlagEvaluation = z.output<typeof featureFlagEvaluationSchema>

export const featureFlagEventActionSchema = z.enum([
    'created',
    'updated',
    'deleted',
    'enabled',
    'disabled',
    'value_changed',
    'rollout_changed',
    'scope_changed',
])
export type FeatureFlagEventAction = z.output<
    typeof featureFlagEventActionSchema
>

/** The mutable row, stored with an event so a deleted flag's history is readable. */
export const featureFlagSnapshotSchema = z.object({
    key: featureFlagKeySchema,
    name: z.string(),
    description: z.string(),
    kind: featureFlagKindSchema,
    value: featureFlagValueSchema,
    enabled: z.boolean(),
    scopeKind: featureFlagScopeKindSchema,
    scopeRef: z.string(),
    projectId: z.uuid().nullable(),
    environmentId: z.uuid().nullable(),
    serviceId: z.uuid().nullable(),
    priority: z.number().int(),
    rolloutPercentage: z.number().int().min(0).max(100),
    rowVersion: z.number().int().positive(),
    updatedAt: z.iso.datetime(),
})
export type FeatureFlagSnapshot = z.output<typeof featureFlagSnapshotSchema>

export const featureFlagEventSchema = z.object({
    id: z.uuid(),
    /** The flag's id at the time of the event; still valid after a delete. */
    flagId: z.uuid(),
    action: featureFlagEventActionSchema,
    actorId: z.string().nullable(),
    before: featureFlagSnapshotSchema.nullable(),
    after: featureFlagSnapshotSchema.nullable(),
    note: z.string(),
    createdAt: z.iso.datetime(),
})
export type FeatureFlagEvent = z.output<typeof featureFlagEventSchema>

export const featureFlagEventsSchema = z.object({
    events: z.array(featureFlagEventSchema),
    generatedAt: z.iso.datetime(),
})
export type FeatureFlagEvents = z.output<typeof featureFlagEventsSchema>

/** `platform` names no target; the other scopes name exactly one. */
function featureFlagScopeRefinement(
    value: {
        scopeKind: FeatureFlagScopeKind
        projectId: string | null
        environmentId: string | null
        serviceId: string | null
    },
    context: z.core.$RefinementCtx
): void {
    const check = (
        ok: boolean,
        message: string,
        path: 'projectId' | 'environmentId' | 'serviceId'
    ): void => {
        if (!ok) context.addIssue({ code: 'custom', message, path: [path] })
    }

    check(
        value.scopeKind === 'project'
            ? value.projectId !== null
            : value.projectId === null,
        'a project flag needs a project; other scopes must not name one',
        'projectId'
    )
    check(
        value.scopeKind === 'environment'
            ? value.environmentId !== null
            : value.environmentId === null,
        'an environment flag needs an environment; other scopes must not name one',
        'environmentId'
    )
    check(
        value.scopeKind === 'service'
            ? value.serviceId !== null
            : value.serviceId === null,
        'a service flag needs a service; other scopes must not name one',
        'serviceId'
    )
}

/** The stored `kind` is the value's runtime kind; a mismatch is never coerced. */
function featureFlagValueKindRefinement(
    value: { kind: FeatureFlagKind; value: FeatureFlagValue },
    context: z.core.$RefinementCtx
): void {
    const actual = valueKindOf(value.value)
    if (actual === value.kind) return
    context.addIssue({
        code: 'custom',
        message: `a ${value.kind} flag needs a ${value.kind} value (received ${actual ?? 'an unsupported value'})`,
        path: ['value'],
    })
}

function valueKindOf(value: FeatureFlagValue): FeatureFlagKind | null {
    if (typeof value === 'boolean') return 'boolean'
    if (typeof value === 'string') return 'string'
    if (typeof value === 'number')
        return Number.isFinite(value) ? 'number' : null
    if (Array.isArray(value)) return 'json'
    if (typeof value === 'object') return 'json'
    return null
}

const flagOps = standard.zod(featureFlagSchema, 'featureFlag')
const flagListOps = standard.zod(featureFlagListSchema, 'featureFlagList')
const flagCreateOps = standard.zod(featureFlagSchema, 'featureFlagCreate')
const flagUpdateOps = standard.zod(featureFlagSchema, 'featureFlagUpdate')
const flagDeleteOps = standard.zod(
    featureFlagDeleteResultSchema,
    'featureFlagDelete'
)
const flagEvaluateOps = standard.zod(
    featureFlagEvaluationSchema,
    'featureFlagEvaluate'
)
const flagEventsOps = standard.zod(featureFlagEventsSchema, 'featureFlagEvents')

export const featureFlagListContract = flagListOps
    .list()
    .path('/flags')
    .input((b) => b.query(featureFlagListQuerySchema))
    .output(featureFlagListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const featureFlagGetContract = flagOps
    .read()
    .path('/flags/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(featureFlagSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const featureFlagCreateContract = flagCreateOps
    .create()
    .path('/flags')
    .input((b) => b.body(featureFlagCreateSchema))
    .output(featureFlagSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const featureFlagUpdateContract = flagUpdateOps
    .patch()
    .path('/flags/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).body(featureFlagUpdateSchema)
    )
    .output(featureFlagSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const featureFlagDeleteContract = flagDeleteOps
    .delete()
    .path('/flags/{id}')
    .input((b) =>
        b.params(z.object({ id: z.uuid() })).query(featureFlagDeleteQuerySchema)
    )
    .output(featureFlagDeleteResultSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const featureFlagEvaluateContract = flagEvaluateOps
    .create()
    .path('/flags/evaluate')
    .input((b) => b.body(featureFlagEvaluateSchema))
    .output(featureFlagEvaluationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const featureFlagEventsContract = flagEventsOps
    .read()
    .path('/flags/{id}/events')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(featureFlagEventsSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

// ── Scheduled changes, approvals and delegations ────────────────────────────

export const featureFlagScheduleStatusSchema = z.enum([
    'pending_approval',
    'approved',
    'applied',
    'rejected',
    'cancelled',
    'refused',
])
export type FeatureFlagScheduleStatus = z.output<
    typeof featureFlagScheduleStatusSchema
>

export const featureFlagScheduleFailureCodeSchema = z.enum([
    'flag_change_pending_approval',
    'flag_schedule_conflict',
])
export type FeatureFlagScheduleFailureCode = z.output<
    typeof featureFlagScheduleFailureCodeSchema
>

/**
 * The fields a scheduled change may patch. Key and scope are intentionally absent:
 * a delayed mutation cannot rename or move a flag out from under its approvers.
 */
export const featureFlagSchedulePatchSchema = z
    .object({
        name: z.string().trim().min(1).max(200).optional(),
        description: z.string().max(4000).optional(),
        kind: featureFlagKindSchema.optional(),
        value: featureFlagValueSchema.optional(),
        enabled: z.boolean().optional(),
        priority: z.number().int().optional(),
        rolloutPercentage: z.number().int().min(0).max(100).optional(),
    })
    .strict()
    .superRefine((value, context) => {
        if (value.kind !== undefined && value.value !== undefined) {
            featureFlagValueKindRefinement(
                { kind: value.kind, value: value.value },
                context
            )
        }
    })
export type FeatureFlagSchedulePatch = z.output<
    typeof featureFlagSchedulePatchSchema
>

export const featureFlagScheduleSchema = z.object({
    id: z.uuid(),
    flagId: z.uuid(),
    /** Snapshot of the flag's scope at request time. */
    flagScopeKind: featureFlagScopeKindSchema,
    scopeRef: z.string(),
    patch: featureFlagSchedulePatchSchema,
    baseRowVersion: z.number().int().positive(),
    scheduledFor: z.iso.datetime(),
    status: featureFlagScheduleStatusSchema,
    requestedBy: z.string(),
    approvedBy: z.string().nullable(),
    approvedAt: z.iso.datetime().nullable(),
    appliedAt: z.iso.datetime().nullable(),
    appliedBy: z.string().nullable(),
    failureCode: featureFlagScheduleFailureCodeSchema.nullable(),
    failureReason: z.string().nullable(),
    cancelledBy: z.string().nullable(),
    cancelledAt: z.iso.datetime().nullable(),
    cancelNote: z.string(),
    note: z.string(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type FeatureFlagSchedule = z.output<typeof featureFlagScheduleSchema>

export const featureFlagScheduleCreateSchema = z.object({
    /** The version the requester read; a delayed apply refuses if it moved. */
    rowVersion: z.number().int().positive(),
    scheduledFor: z.iso.datetime(),
    patch: featureFlagSchedulePatchSchema,
    note: z.string().trim().max(500).optional(),
})
export type FeatureFlagScheduleCreate = z.output<
    typeof featureFlagScheduleCreateSchema
>

export const featureFlagScheduleListSchema = z.object({
    items: z.array(featureFlagScheduleSchema),
    generatedAt: z.iso.datetime(),
})
export type FeatureFlagScheduleList = z.output<
    typeof featureFlagScheduleListSchema
>

export const featureFlagScheduleApproveSchema = z.object({
    note: z.string().trim().max(500).optional(),
})
export type FeatureFlagScheduleApprove = z.output<
    typeof featureFlagScheduleApproveSchema
>

export const featureFlagScheduleRejectSchema = z.object({
    reason: z.string().trim().min(1).max(500),
})
export type FeatureFlagScheduleReject = z.output<
    typeof featureFlagScheduleRejectSchema
>

export const featureFlagScheduleCancelSchema = z.object({
    note: z.string().trim().max(500).optional(),
})
export type FeatureFlagScheduleCancel = z.output<
    typeof featureFlagScheduleCancelSchema
>

export const featureFlagScheduleDueQuerySchema = z.object({
    flagId: z.uuid().optional(),
})
export type FeatureFlagScheduleDueQuery = z.output<
    typeof featureFlagScheduleDueQuerySchema
>

/** The two custom 409 refusals the schedule surface can raise. */
export const featureFlagScheduleConflictReasonSchema = z.enum([
    'flag_change_pending_approval',
    'flag_schedule_conflict',
])
export type FeatureFlagScheduleConflictReason = z.output<
    typeof featureFlagScheduleConflictReasonSchema
>

export const featureFlagScheduleConflictPayloadSchema =
    standardDomainErrorPayloadSchema.extend({
        reason: featureFlagScheduleConflictReasonSchema,
    })
export type FeatureFlagScheduleConflictPayload = z.output<
    typeof featureFlagScheduleConflictPayloadSchema
>

export const featureFlagChangePendingApprovalCode =
    'flag_change_pending_approval'
export const featureFlagScheduleConflictCode = 'flag_schedule_conflict'

export const featureFlagDelegationScopeKindSchema = z.enum([
    'organization',
    'flag',
])
export type FeatureFlagDelegationScopeKind = z.output<
    typeof featureFlagDelegationScopeKindSchema
>

export const featureFlagDelegationSchema = z.object({
    id: z.uuid(),
    delegatorId: z.string(),
    delegateId: z.string(),
    scopeKind: featureFlagDelegationScopeKindSchema,
    flagId: z.uuid().nullable(),
    startsAt: z.iso.datetime(),
    expiresAt: z.iso.datetime(),
    revokedAt: z.iso.datetime().nullable(),
    revokedBy: z.string().nullable(),
    note: z.string(),
    createdBy: z.string(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
})
export type FeatureFlagDelegation = z.output<typeof featureFlagDelegationSchema>
export type FeatureFlagApprovalDelegation = FeatureFlagDelegation

export const featureFlagDelegationListSchema = z.object({
    items: z.array(featureFlagDelegationSchema),
    generatedAt: z.iso.datetime(),
})
export type FeatureFlagDelegationList = z.output<
    typeof featureFlagDelegationListSchema
>

export const featureFlagDelegationCreateSchema = z
    .object({
        delegatorId: z.string().trim().min(1).max(200),
        delegateId: z.string().trim().min(1).max(200),
        scopeKind: featureFlagDelegationScopeKindSchema.default('organization'),
        flagId: z.uuid().nullable().default(null),
        startsAt: z.iso.datetime().optional(),
        expiresAt: z.iso.datetime(),
        note: z.string().trim().max(500).optional(),
    })
    .superRefine((value, context) => {
        if (value.scopeKind === 'organization' && value.flagId !== null) {
            context.addIssue({
                code: 'custom',
                message: 'an organization delegation must not name a flag',
                path: ['flagId'],
            })
        }
        if (value.scopeKind === 'flag' && value.flagId === null) {
            context.addIssue({
                code: 'custom',
                message: 'a flag delegation must name the flag',
                path: ['flagId'],
            })
        }
        if (
            value.startsAt !== undefined &&
            Date.parse(value.expiresAt) <= Date.parse(value.startsAt)
        ) {
            context.addIssue({
                code: 'custom',
                message: 'expiresAt must be after startsAt',
                path: ['expiresAt'],
            })
        }
    })
export type FeatureFlagDelegationCreate = z.output<
    typeof featureFlagDelegationCreateSchema
>

function featureFlagScheduleErrorContracts(
    e: (code?: string) => ErrorDefinitionBuilder
) {
    return [
        ...standardDomainErrorContracts(e),
        e(featureFlagChangePendingApprovalCode)
            .message('This flag change is waiting for approval.')
            .status(409)
            .data(featureFlagScheduleConflictPayloadSchema),
        e(featureFlagScheduleConflictCode)
            .message(
                'The schedule conflicts with the current flag or cannot apply.'
            )
            .status(409)
            .data(featureFlagScheduleConflictPayloadSchema),
    ]
}

const flagScheduleOps = standard.zod(
    featureFlagScheduleSchema,
    'featureFlagSchedule'
)
const flagScheduleListOps = standard.zod(
    featureFlagScheduleListSchema,
    'featureFlagScheduleList'
)
const flagDelegationOps = standard.zod(
    featureFlagDelegationSchema,
    'featureFlagDelegation'
)
const flagDelegationListOps = standard.zod(
    featureFlagDelegationListSchema,
    'featureFlagDelegationList'
)

export const featureFlagScheduleContract = flagScheduleOps
    .create()
    .path('/flags/{id}/schedules')
    .input((b) =>
        b
            .params(z.object({ id: z.uuid() }))
            .body(featureFlagScheduleCreateSchema)
    )
    .output(featureFlagScheduleSchema)
    .errors((e) => featureFlagScheduleErrorContracts(e))
    .build()

export const featureFlagSchedulesContract = flagScheduleListOps
    .read()
    .path('/flags/{id}/schedules')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(featureFlagScheduleListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const featureFlagScheduleApproveContract = flagScheduleOps
    .create()
    .path('/flags/schedules/{scheduleId}/approve')
    .input((b) =>
        b
            .params(z.object({ scheduleId: z.uuid() }))
            .body(featureFlagScheduleApproveSchema.optional())
    )
    .output(featureFlagScheduleSchema)
    .errors((e) => featureFlagScheduleErrorContracts(e))
    .build()

export const featureFlagScheduleRejectContract = flagScheduleOps
    .create()
    .path('/flags/schedules/{scheduleId}/reject')
    .input((b) =>
        b
            .params(z.object({ scheduleId: z.uuid() }))
            .body(featureFlagScheduleRejectSchema)
    )
    .output(featureFlagScheduleSchema)
    .errors((e) => featureFlagScheduleErrorContracts(e))
    .build()

export const featureFlagScheduleCancelContract = flagScheduleOps
    .create()
    .path('/flags/schedules/{scheduleId}/cancel')
    .input((b) =>
        b
            .params(z.object({ scheduleId: z.uuid() }))
            .body(featureFlagScheduleCancelSchema.optional())
    )
    .output(featureFlagScheduleSchema)
    .errors((e) => featureFlagScheduleErrorContracts(e))
    .build()

export const featureFlagScheduleListDueContract = flagScheduleListOps
    .read()
    .path('/flags/schedules/due')
    .input((b) => b.query(featureFlagScheduleDueQuerySchema))
    .output(featureFlagScheduleListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const featureFlagDelegationListContract = flagDelegationListOps
    .list()
    .path('/flags/delegations')
    .input(z.object({}).optional())
    .output(featureFlagDelegationListSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const featureFlagDelegationCreateContract = flagDelegationOps
    .create()
    .path('/flags/delegations')
    .input((b) => b.body(featureFlagDelegationCreateSchema))
    .output(featureFlagDelegationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const featureFlagDelegationRevokeContract = flagDelegationOps
    .delete()
    .path('/flags/delegations/{id}')
    .input((b) => b.params(z.object({ id: z.uuid() })))
    .output(featureFlagDelegationSchema)
    .errors((e) => [...standardDomainErrorContracts(e)])
    .build()

export const flagsContract = oc.router({
    list: featureFlagListContract,
    get: featureFlagGetContract,
    create: featureFlagCreateContract,
    update: featureFlagUpdateContract,
    delete: featureFlagDeleteContract,
    evaluate: featureFlagEvaluateContract,
    events: featureFlagEventsContract,
    schedule: featureFlagScheduleContract,
    schedules: featureFlagSchedulesContract,
    approve: featureFlagScheduleApproveContract,
    reject: featureFlagScheduleRejectContract,
    cancel: featureFlagScheduleCancelContract,
    listDue: featureFlagScheduleListDueContract,
    listDelegations: featureFlagDelegationListContract,
    createDelegation: featureFlagDelegationCreateContract,
    revokeDelegation: featureFlagDelegationRevokeContract,
})

export type FlagsContract = typeof flagsContract
