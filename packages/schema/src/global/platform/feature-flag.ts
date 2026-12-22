import { sql } from 'drizzle-orm'
import {
    boolean,
    check,
    index,
    integer,
    jsonb,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid,
} from 'drizzle-orm/pg-core'

import { projects, services } from '../project/deployment'
import { environments } from '../project/environment'

/**
 * Persisted feature flags, their scopes and the pure evaluation SDK.
 *
 * ── WHY THE FLAG IS A ROW, NOT AN ENVIRONMENT VARIABLE ──────────────────────
 * A rollout changes while the process is up: an operator enables a flag for one
 * project, rolls it out to a slice of subjects, or kills it during an incident.
 * A row is the only place every replica can agree on without a deploy, and the
 * audit trail is what explains a change after the incident. The value kinds are
 * stored (`boolean`, `string`, `number`, `json`) so a consumer never guesses what
 * an untyped string meant.
 *
 * ── WHY THE SCOPE IS FOUR COLUMNS, NOT A POLYMORPHIC JSON BLOB ───────────────
 * `platform | project | environment | service` is a closed vocabulary and each
 * scope names exactly one target. Four typed ids plus a CHECK make an incoherent
 * row impossible: a project row cannot carry an environment id, and `scope_ref`
 * is the id the unique key and the evaluator use, kept identical by the CHECK.
 *
 * ── WHY `row_version` ───────────────────────────────────────────────────────
 * Two operators editing one flag is normal during a rollout. Every write names the
 * version it read; a stale write is refused instead of silently overwriting the
 * other person's kill switch.
 *
 * ── WHY THE EVALUATOR IS A PURE FUNCTION HERE ───────────────────────────────
 * `evaluateFeatureFlag` takes candidate rows, a context and the caller's explicit
 * fallback and returns a decision. No database, no clock, no environment: the BFF
 * and the runtime SDK can both call it, and the rules are unit-testable without a
 * store. The caller must supply the fallback — this module never invents a default
 * value, because "the flag is missing" and "the product wants false" are different
 * facts.
 */

/** The stored value kinds. The database CHECK lists the same four. */
export type FeatureFlagKind = 'boolean' | 'string' | 'number' | 'json'

/** A JSON object or array, the only two JSON container shapes a `json` flag may hold. */
export type FeatureFlagJsonValue = Record<string, unknown> | unknown[]

/** What a flag may store. `null` is deliberately not a value: absence is not a flag value. */
export type FeatureFlagValue = boolean | string | number | FeatureFlagJsonValue

/** Where a flag applies. The evaluator ranks service > environment > project > platform. */
export type FeatureFlagScopeKind =
    'platform' | 'project' | 'environment' | 'service'

/** The scope someone is evaluating a flag in. */
export type FeatureFlagEvaluationContext = {
    readonly organizationId: string
    readonly projectId?: string
    readonly environmentId?: string
    readonly serviceId?: string
    /** The person or device the rollout buckets; absent means "no rollout bucket". */
    readonly subjectId?: string
}

/** The row fields the pure evaluator needs. Timestamps are ISO strings. */
export type FeatureFlagCandidate = {
    readonly id: string
    readonly key: string
    readonly kind: FeatureFlagKind
    readonly value: FeatureFlagValue
    readonly enabled: boolean
    readonly scopeKind: FeatureFlagScopeKind
    readonly scopeRef: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly serviceId: string | null
    readonly priority: number
    readonly rolloutPercentage: number
    readonly updatedAt: string
}

/**
 * Why an evaluation did not serve the stored value.
 *
 * `matched` is the only success. Every refusal names its cause and returns the
 * caller's fallback: a disabled row is an explicit kill switch (it does not fall
 * through to a lower scope), an unknown key/scope is not a stored value, a kind
 * mismatch is never coerced, and a missing subject cannot be placed in a shared
 * rollout bucket.
 */
export type FeatureFlagEvaluationReason =
    'matched' | 'rollout_excluded' | 'unknown' | 'disabled' | 'kind_mismatch'

export type FeatureFlagEvaluationSource = 'flag' | 'fallback'

export type FeatureFlagEvaluation<T extends FeatureFlagValue> = {
    readonly key: string
    readonly value: T
    readonly kind: FeatureFlagKind
    readonly source: FeatureFlagEvaluationSource
    readonly reason: FeatureFlagEvaluationReason
    /** The stored row that decided (or refused); null when nothing matched. */
    readonly flagId: string | null
    readonly scopeKind: FeatureFlagScopeKind | null
}

/** The rank the evaluator uses: the more specific scope wins. */
const SCOPE_RANK: Readonly<Record<FeatureFlagScopeKind, number>> = {
    platform: 0,
    project: 1,
    environment: 2,
    service: 3,
}

/** `jsonb_typeof` for a value that came from typed code; null for a value no kind accepts. */
function valueKindOf(value: unknown): FeatureFlagKind | null {
    if (typeof value === 'boolean') return 'boolean'
    if (typeof value === 'string') return 'string'
    if (typeof value === 'number')
        return Number.isFinite(value) ? 'number' : null
    if (Array.isArray(value)) return 'json'
    if (typeof value === 'object' && value !== null) return 'json'
    return null
}

/**
 * FNV-1a 32-bit. One small deterministic hash, no dependency: the same
 * `${key}:${subjectId}` must bucket identically in the BFF and the runtime SDK.
 */
function fnv1a32(input: string): number {
    let hash = 0x811c9dc5
    for (let index = 0; index < input.length; index += 1) {
        hash ^= input.charCodeAt(index)
        hash = Math.imul(hash, 0x01000193)
    }
    return hash >>> 0
}

/** Does this row apply in `context`? Platform always does; the rest need their id. */
function matchesScope(
    candidate: FeatureFlagCandidate,
    context: FeatureFlagEvaluationContext
): boolean {
    switch (candidate.scopeKind) {
        case 'platform':
            return true
        case 'project':
            return (
                context.projectId !== undefined &&
                candidate.projectId === context.projectId
            )
        case 'environment':
            return (
                context.environmentId !== undefined &&
                candidate.environmentId === context.environmentId
            )
        case 'service':
            return (
                context.serviceId !== undefined &&
                candidate.serviceId === context.serviceId
            )
    }
}

/** Service > environment > project > platform, then priority, freshness and id. */
function compareCandidates(
    left: FeatureFlagCandidate,
    right: FeatureFlagCandidate
): number {
    const scope = SCOPE_RANK[right.scopeKind] - SCOPE_RANK[left.scopeKind]
    if (scope !== 0) return scope
    if (left.priority !== right.priority) return right.priority - left.priority
    if (left.updatedAt !== right.updatedAt) {
        return left.updatedAt < right.updatedAt ? 1 : -1
    }
    if (left.id === right.id) return 0
    return left.id < right.id ? -1 : 1
}

/**
 * Evaluate one key against the rows stored for it.
 *
 * `candidates` are the rows for ONE key (the BFF reads by org+key, including
 * disabled rows). `requestedKey` is optional so an unknown key can still be named
 * honestly; when omitted, the key comes from the first candidate.
 *
 * The caller's `fallback` is returned untouched for every refusal. Nothing here
 * coerces a stored value to the fallback's type or invents a default.
 */
export function evaluateFeatureFlag<T extends FeatureFlagValue>(
    candidates: readonly FeatureFlagCandidate[],
    context: FeatureFlagEvaluationContext,
    fallback: T,
    requestedKey?: string
): FeatureFlagEvaluation<T> {
    const key = requestedKey ?? candidates[0]?.key ?? ''
    const fallbackKind = valueKindOf(fallback)
    const refuse = (
        reason: Exclude<FeatureFlagEvaluationReason, 'matched'>,
        candidate?: FeatureFlagCandidate
    ): FeatureFlagEvaluation<T> => ({
        key,
        value: fallback,
        kind: fallbackKind ?? 'string',
        source: 'fallback',
        reason,
        flagId: candidate?.id ?? null,
        scopeKind: candidate?.scopeKind ?? null,
    })

    if (fallbackKind === null) return refuse('kind_mismatch')

    const forKey = candidates.filter((candidate) => candidate.key === key)
    const matching = forKey.filter((candidate) =>
        matchesScope(candidate, context)
    )
    if (matching.length === 0) return refuse('unknown')

    // A disabled row at the winning scope is a kill switch, not a row to skip:
    // falling through to a lower scope would resurrect a flag an operator killed.
    const winner = [...matching].sort(compareCandidates)[0]
    if (winner === undefined) return refuse('unknown')
    if (!winner.enabled) return refuse('disabled', winner)
    if (winner.kind !== fallbackKind) return refuse('kind_mismatch', winner)
    if (valueKindOf(winner.value) !== winner.kind) {
        return refuse('kind_mismatch', winner)
    }

    if (winner.rolloutPercentage < 100) {
        const subjectId = context.subjectId
        if (subjectId === undefined || subjectId.trim() === '') {
            // A shared bucket would include or exclude every anonymous caller at
            // once. Refuse instead, and say which refusal it was.
            return refuse('rollout_excluded', winner)
        }
        const bucket = fnv1a32(`${winner.key}:${subjectId}`) % 100
        if (bucket >= winner.rolloutPercentage) {
            return refuse('rollout_excluded', winner)
        }
    }

    return {
        key,
        value: winner.value as T,
        kind: winner.kind,
        source: 'flag',
        reason: 'matched',
        flagId: winner.id,
        scopeKind: winner.scopeKind,
    }
}

/**
 * The flag itself. `scope_ref` is the target id as text (`'platform'` for the
 * platform scope); the CHECK keeps it equal to the matching typed id.
 */
export const featureFlags = pgTable(
    'feature_flags',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        /** Stable consumer key (`checkout.v2`), unique per tenant + scope. */
        key: text('key').notNull(),
        name: text('name').notNull(),
        description: text('description').notNull().default(''),
        /** What the stored value is; the JSON-kind CHECK keeps the two in step. */
        kind: text('kind').$type<FeatureFlagKind>().notNull(),
        /** The value itself. Never null, never coerced. */
        value: jsonb('value').$type<FeatureFlagValue>().notNull(),
        /** False is a kill switch at this scope; it does not fall through. */
        enabled: boolean('enabled').notNull().default(true),
        scopeKind: text('scope_kind').$type<FeatureFlagScopeKind>().notNull(),
        /** `'platform'` or the scoped row id as text. */
        scopeRef: text('scope_ref').notNull(),
        projectId: uuid('project_id').references(() => projects.id, {
            onDelete: 'cascade',
        }),
        environmentId: uuid('environment_id').references(
            () => environments.id,
            { onDelete: 'cascade' }
        ),
        serviceId: uuid('service_id').references(() => services.id, {
            onDelete: 'cascade',
        }),
        /** Higher wins within one scope. */
        priority: integer('priority').notNull().default(0),
        /** Percentage of subjects that get the value; 100 serves everyone. */
        rolloutPercentage: integer('rollout_percentage').notNull().default(100),
        /** Optimistic concurrency: a write names the version it read. */
        rowVersion: integer('row_version').notNull().default(1),
        createdBy: text('created_by'),
        updatedBy: text('updated_by'),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        // One key may exist once per scope, not once per tenant: a platform flag and
        // a service override deliberately share the same consumer key.
        uniqueIndex('feature_flags_org_key_scope_uidx').on(
            table.organizationId,
            table.key,
            table.scopeKind,
            table.scopeRef
        ),
        index('feature_flags_org_key_idx').on(table.organizationId, table.key),
        index('feature_flags_org_project_idx').on(
            table.organizationId,
            table.projectId
        ),
        check(
            'feature_flags_key_check',
            sql`${table.key} ~ '^[a-z0-9][a-z0-9._-]{0,119}$'`
        ),
        check(
            'feature_flags_kind_check',
            sql`${table.kind} IN ('boolean', 'string', 'number', 'json')`
        ),
        check(
            'feature_flags_rollout_check',
            sql`${table.rolloutPercentage} BETWEEN 0 AND 100`
        ),
        check('feature_flags_row_version_check', sql`${table.rowVersion} >= 1`),
        check(
            'feature_flags_scope_check',
            sql`(
                (${table.scopeKind} = 'platform'
                    AND ${table.projectId} IS NULL
                    AND ${table.environmentId} IS NULL
                    AND ${table.serviceId} IS NULL
                    AND ${table.scopeRef} = 'platform')
                OR (${table.scopeKind} = 'project'
                    AND ${table.projectId} IS NOT NULL
                    AND ${table.environmentId} IS NULL
                    AND ${table.serviceId} IS NULL
                    AND ${table.scopeRef} = ${table.projectId}::text)
                OR (${table.scopeKind} = 'environment'
                    AND ${table.projectId} IS NULL
                    AND ${table.environmentId} IS NOT NULL
                    AND ${table.serviceId} IS NULL
                    AND ${table.scopeRef} = ${table.environmentId}::text)
                OR (${table.scopeKind} = 'service'
                    AND ${table.projectId} IS NULL
                    AND ${table.environmentId} IS NULL
                    AND ${table.serviceId} IS NOT NULL
                    AND ${table.scopeRef} = ${table.serviceId}::text)
            )`
        ),
        check(
            'feature_flags_value_kind_check',
            sql`(
                (${table.kind} = 'boolean' AND jsonb_typeof(${table.value}) = 'boolean')
                OR (${table.kind} = 'string' AND jsonb_typeof(${table.value}) = 'string')
                OR (${table.kind} = 'number' AND jsonb_typeof(${table.value}) = 'number')
                OR (${table.kind} = 'json' AND jsonb_typeof(${table.value}) IN ('object', 'array'))
            )`
        ),
    ]
)

/**
 * The append-only audit trail of one flag.
 *
 * ── WHY `flag_id` IS NOT A FOREIGN KEY ──────────────────────────────────────
 * The design called for `ON DELETE CASCADE`, but that contradicts the requirement
 * to record a `deleted` event: cascading would erase the delete row and every
 * earlier event at exactly the moment the audit matters most. A historical id is
 * still a valid lookup key after the flag is gone, so the column is a plain uuid
 * and `events(flagId)` keeps answering for a deleted flag. The alternative
 * (`ON DELETE SET NULL`) would lose the association instead.
 */
export const featureFlagEvents = pgTable(
    'feature_flag_events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /** The flag's id at the time of the event; kept after deletion on purpose. */
        flagId: uuid('flag_id').notNull(),
        organizationId: text('organization_id').notNull(),
        action: text('action')
            .$type<
                | 'created'
                | 'updated'
                | 'deleted'
                | 'enabled'
                | 'disabled'
                | 'value_changed'
                | 'rollout_changed'
                | 'scope_changed'
            >()
            .notNull(),
        actorId: text('actor_id'),
        /** The row before the write; null on create. */
        before: jsonb('before').$type<FeatureFlagSnapshot | null>(),
        /** The row after the write; null on delete. */
        after: jsonb('after').$type<FeatureFlagSnapshot | null>(),
        note: text('note').notNull().default(''),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('feature_flag_events_flag_created_idx').on(
            table.flagId,
            table.createdAt.desc()
        ),
        check(
            'feature_flag_events_action_check',
            sql`${table.action} IN (
                'created', 'updated', 'deleted', 'enabled', 'disabled',
                'value_changed', 'rollout_changed', 'scope_changed'
            )`
        ),
    ]
)

/** The mutable row shape stored in an event's before/after snapshot. */
export type FeatureFlagSnapshot = {
    readonly key: string
    readonly name: string
    readonly description: string
    readonly kind: FeatureFlagKind
    readonly value: FeatureFlagValue
    readonly enabled: boolean
    readonly scopeKind: FeatureFlagScopeKind
    readonly scopeRef: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly serviceId: string | null
    readonly priority: number
    readonly rolloutPercentage: number
    readonly rowVersion: number
    readonly updatedAt: string
}

export type FeatureFlagRow = typeof featureFlags.$inferSelect
export type FeatureFlagInsert = typeof featureFlags.$inferInsert
export type FeatureFlagEventRow = typeof featureFlagEvents.$inferSelect
export type FeatureFlagEventInsert = typeof featureFlagEvents.$inferInsert

// ── Scheduled flag changes, approvals and approval delegations ─────────────

export type FeatureFlagScheduleStatus =
    | 'pending_approval'
    | 'approved'
    | 'applied'
    | 'rejected'
    | 'cancelled'
    | 'refused'

export type FeatureFlagScheduleFailureCode =
    'flag_change_pending_approval' | 'flag_schedule_conflict'

/** The fields a scheduled change may patch. Key and scope are immutable here. */
export type FeatureFlagSchedulePatch = {
    readonly name?: string
    readonly description?: string
    readonly kind?: FeatureFlagKind
    readonly value?: FeatureFlagValue
    readonly enabled?: boolean
    readonly priority?: number
    readonly rolloutPercentage?: number
}

export type FeatureFlagApprovalDecision = 'approved' | 'rejected'

export type FeatureFlagDelegationScopeKind = 'organization' | 'flag'

/**
 * A delegation of approval authority. It never grants flag write access: it only
 * lets the delegate cast an approval/rejection for the delegator's tenant (and,
 * for a flag-scoped row, one exact flag).
 */
export const featureFlagApprovalDelegations = pgTable(
    'feature_flag_approval_delegations',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        delegatorId: text('delegator_id').notNull(),
        delegateId: text('delegate_id').notNull(),
        scopeKind: text('scope_kind')
            .$type<FeatureFlagDelegationScopeKind>()
            .notNull()
            .default('organization'),
        flagId: uuid('flag_id').references(() => featureFlags.id, {
            onDelete: 'cascade',
        }),
        startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
        expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
        revokedAt: timestamp('revoked_at', { withTimezone: true }),
        revokedBy: text('revoked_by'),
        note: text('note').notNull().default(''),
        createdBy: text('created_by').notNull(),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('feature_flag_approval_delegations_org_delegate_expires_idx').on(
            table.organizationId,
            table.delegateId,
            table.expiresAt
        ),
        index('feature_flag_approval_delegations_org_delegator_idx').on(
            table.organizationId,
            table.delegatorId
        ),
        check(
            'feature_flag_approval_delegations_scope_kind_check',
            sql`${table.scopeKind} IN ('organization', 'flag')`
        ),
        check(
            'feature_flag_approval_delegations_scope_coherence_check',
            sql`(
                (${table.scopeKind} = 'organization' AND ${table.flagId} IS NULL)
                OR (${table.scopeKind} = 'flag' AND ${table.flagId} IS NOT NULL)
            )`
        ),
        check(
            'feature_flag_approval_delegations_window_check',
            sql`${table.expiresAt} > ${table.startsAt}`
        ),
        check(
            'feature_flag_approval_delegations_not_self_check',
            sql`${table.delegateId} <> ${table.delegatorId}`
        ),
    ]
)

/**
 * A delayed, approved flag mutation. The patch and the scope are snapshotted at
 * request time; the due apply re-checks the live row and approver authority.
 */
export const featureFlagSchedules = pgTable(
    'feature_flag_schedules',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        flagId: uuid('flag_id')
            .notNull()
            .references(() => featureFlags.id, { onDelete: 'cascade' }),
        flagScopeKind: text('flag_scope_kind')
            .$type<FeatureFlagScopeKind>()
            .notNull(),
        scopeRef: text('scope_ref').notNull(),
        patch: jsonb('patch').$type<FeatureFlagSchedulePatch>().notNull(),
        baseRowVersion: integer('base_row_version').notNull(),
        scheduledFor: timestamp('scheduled_for', {
            withTimezone: true,
        }).notNull(),
        status: text('status')
            .$type<FeatureFlagScheduleStatus>()
            .notNull()
            .default('pending_approval'),
        requestedBy: text('requested_by').notNull(),
        approvedBy: text('approved_by'),
        approvedAt: timestamp('approved_at', { withTimezone: true }),
        appliedAt: timestamp('applied_at', { withTimezone: true }),
        appliedBy: text('applied_by'),
        failureCode:
            text('failure_code').$type<FeatureFlagScheduleFailureCode>(),
        failureReason: text('failure_reason'),
        cancelledBy: text('cancelled_by'),
        cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
        cancelNote: text('cancel_note').notNull().default(''),
        note: text('note').notNull().default(''),
        createdAt: timestamp('created_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        index('feature_flag_schedules_org_status_scheduled_idx').on(
            table.organizationId,
            table.status,
            table.scheduledFor
        ),
        index('feature_flag_schedules_org_flag_scheduled_idx').on(
            table.organizationId,
            table.flagId,
            table.scheduledFor
        ),
        check(
            'feature_flag_schedules_status_check',
            sql`${table.status} IN ('pending_approval', 'approved', 'applied', 'rejected', 'cancelled', 'refused')`
        ),
        check(
            'feature_flag_schedules_base_row_version_check',
            sql`${table.baseRowVersion} >= 1`
        ),
        check(
            'feature_flag_schedules_patch_object_check',
            sql`jsonb_typeof(${table.patch}) = 'object'`
        ),
        check(
            'feature_flag_schedules_failure_code_check',
            sql`${table.failureCode} IS NULL OR ${table.failureCode} IN ('flag_change_pending_approval', 'flag_schedule_conflict')`
        ),
    ]
)

/** One approval/rejection decision per approver per schedule. */
export const featureFlagChangeApprovals = pgTable(
    'feature_flag_change_approvals',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        organizationId: text('organization_id').notNull(),
        scheduleId: uuid('schedule_id')
            .notNull()
            .references(() => featureFlagSchedules.id, { onDelete: 'cascade' }),
        approverId: text('approver_id').notNull(),
        decision: text('decision')
            .$type<FeatureFlagApprovalDecision>()
            .notNull(),
        reason: text('reason').notNull().default(''),
        delegationId: uuid('delegation_id').references(
            () => featureFlagApprovalDelegations.id,
            { onDelete: 'set null' }
        ),
        decidedAt: timestamp('decided_at', { withTimezone: true })
            .defaultNow()
            .notNull(),
    },
    (table) => [
        uniqueIndex('feature_flag_change_approvals_schedule_approver_uidx').on(
            table.scheduleId,
            table.approverId
        ),
        index('feature_flag_change_approvals_org_approver_idx').on(
            table.organizationId,
            table.approverId
        ),
        check(
            'feature_flag_change_approvals_decision_check',
            sql`${table.decision} IN ('approved', 'rejected')`
        ),
    ]
)

export type FeatureFlagScheduleRow = typeof featureFlagSchedules.$inferSelect
export type FeatureFlagScheduleInsert = typeof featureFlagSchedules.$inferInsert
export type FeatureFlagChangeApprovalRow =
    typeof featureFlagChangeApprovals.$inferSelect
export type FeatureFlagChangeApprovalInsert =
    typeof featureFlagChangeApprovals.$inferInsert
export type FeatureFlagApprovalDelegationRow =
    typeof featureFlagApprovalDelegations.$inferSelect
export type FeatureFlagApprovalDelegationInsert =
    typeof featureFlagApprovalDelegations.$inferInsert
