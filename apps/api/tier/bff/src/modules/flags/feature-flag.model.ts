import type {
    FeatureFlag,
    FeatureFlagEvent,
    FeatureFlagEventAction,
    FeatureFlagKind,
    FeatureFlagApprovalDelegation,
    FeatureFlagDelegationScopeKind,
    FeatureFlagSchedule,
    FeatureFlagScheduleFailureCode,
    FeatureFlagSchedulePatch,
    FeatureFlagScheduleStatus,
    FeatureFlagScopeKind,
    FeatureFlagSnapshot,
    FeatureFlagValue,
} from '@deployer/bff-contracts/modules/flags'
import type { FeatureFlagCandidate } from '@deployer/schema/global/platform/feature-flag'

/**
 * The pure feature-flag rules the BFF service and its spec share.
 *
 * ── WHY SCOPE IS RESOLVED IN ONE PLACE ──────────────────────────────────────
 * `scope_ref` must equal the one typed target id, and the other two ids must be
 * null. Building that shape in create and update separately is how the two drift
 * apart. `resolveScope` is the one function that turns a screen selection into
 * the coherent columns.
 *
 * ── WHY THE EVENT ACTION IS DERIVED HERE ────────────────────────────────────
 * The audit row names what changed (`value_changed`, `rollout_changed`,
 * `scope_changed`, `enabled`/`disabled`). That is a fact about before/after, not
 * a client claim, so it is computed from the two records.
 */

/** The stored row as the repository returns it. Timestamps are ISO strings. */
export type FeatureFlagRecord = {
    readonly id: string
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
    readonly createdBy: string | null
    readonly updatedBy: string | null
    readonly createdAt: string
    readonly updatedAt: string
}

export type FeatureFlagEventRecord = {
    readonly id: string
    readonly flagId: string
    readonly action: FeatureFlagEventAction
    readonly actorId: string | null
    readonly before: FeatureFlagSnapshot | null
    readonly after: FeatureFlagSnapshot | null
    readonly note: string
    readonly createdAt: string
}

/** What one write appends to the audit trail. */
export type FeatureFlagEventWrite = {
    readonly action: FeatureFlagEventAction
    readonly actorId: string
    readonly note: string
}

/** The mutable fields a create may set; defaults are applied here, not by the caller. */
export type FeatureFlagCreateInput = {
    readonly key: string
    readonly name: string
    readonly description?: string
    readonly kind: FeatureFlagKind
    readonly value: FeatureFlagValue
    readonly enabled?: boolean
    readonly scopeKind: FeatureFlagScopeKind
    readonly projectId?: string | null
    readonly environmentId?: string | null
    readonly serviceId?: string | null
    readonly priority?: number
    readonly rolloutPercentage?: number
    readonly note?: string
}

/** A partial write. `rowVersion` is the version the caller read. */
export type FeatureFlagUpdateInput = {
    readonly name?: string
    readonly description?: string
    readonly kind?: FeatureFlagKind
    readonly value?: FeatureFlagValue
    readonly enabled?: boolean
    readonly scopeKind?: FeatureFlagScopeKind
    readonly projectId?: string | null
    readonly environmentId?: string | null
    readonly serviceId?: string | null
    readonly priority?: number
    readonly rolloutPercentage?: number
    readonly rowVersion: number
    readonly note?: string
}

export type FeatureFlagScopeSelection = {
    readonly scopeKind: FeatureFlagScopeKind
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly serviceId: string | null
}

export type FeatureFlagScopeFields = {
    readonly scopeKind: FeatureFlagScopeKind
    readonly scopeRef: string
    readonly projectId: string | null
    readonly environmentId: string | null
    readonly serviceId: string | null
}

export type FeatureFlagScopeResolution =
    | { readonly ok: true; readonly fields: FeatureFlagScopeFields }
    | { readonly ok: false; readonly reason: string }

const KEY_PATTERN = /^[a-z0-9][a-z0-9._-]{0,119}$/

/** The runtime kind of a value; null for something JSON cannot store. */
export function valueKindOf(value: unknown): FeatureFlagKind | null {
    if (typeof value === 'boolean') return 'boolean'
    if (typeof value === 'string') return 'string'
    if (typeof value === 'number')
        return Number.isFinite(value) ? 'number' : null
    if (Array.isArray(value)) return 'json'
    if (typeof value === 'object' && value !== null) return 'json'
    return null
}

/**
 * Turn a scope selection into the coherent columns, or say which target is
 * missing/superfluous. This is what makes the database CHECK impossible to hit
 * through the API.
 */
export function resolveScope(
    selection: FeatureFlagScopeSelection
): FeatureFlagScopeResolution {
    const extras = [
        selection.scopeKind === 'project' ? null : selection.projectId,
        selection.scopeKind === 'environment' ? null : selection.environmentId,
        selection.scopeKind === 'service' ? null : selection.serviceId,
    ].filter((value) => value !== null)

    if (extras.length > 0) {
        return {
            ok: false,
            reason: `A ${selection.scopeKind} flag must not name a project, environment or service it does not apply to.`,
        }
    }

    switch (selection.scopeKind) {
        case 'platform':
            return {
                ok: true,
                fields: {
                    scopeKind: 'platform',
                    scopeRef: 'platform',
                    projectId: null,
                    environmentId: null,
                    serviceId: null,
                },
            }
        case 'project':
            if (selection.projectId === null) {
                return {
                    ok: false,
                    reason: 'Choose the project this flag applies to.',
                }
            }
            return {
                ok: true,
                fields: {
                    scopeKind: 'project',
                    scopeRef: selection.projectId,
                    projectId: selection.projectId,
                    environmentId: null,
                    serviceId: null,
                },
            }
        case 'environment':
            if (selection.environmentId === null) {
                return {
                    ok: false,
                    reason: 'Choose the environment this flag applies to.',
                }
            }
            return {
                ok: true,
                fields: {
                    scopeKind: 'environment',
                    scopeRef: selection.environmentId,
                    projectId: null,
                    environmentId: selection.environmentId,
                    serviceId: null,
                },
            }
        case 'service':
            if (selection.serviceId === null) {
                return {
                    ok: false,
                    reason: 'Choose the service this flag applies to.',
                }
            }
            return {
                ok: true,
                fields: {
                    scopeKind: 'service',
                    scopeRef: selection.serviceId,
                    projectId: null,
                    environmentId: null,
                    serviceId: selection.serviceId,
                },
            }
    }
}

/** The field rules the contract cannot express without knowing the merged row. */
export function validateFeatureFlagFields(input: {
    readonly key?: string
    readonly name: string
    readonly description: string
    readonly kind: FeatureFlagKind
    readonly value: FeatureFlagValue
    readonly priority: number
    readonly rolloutPercentage: number
}): string[] {
    const problems: string[] = []

    if (input.key !== undefined && !KEY_PATTERN.test(input.key)) {
        problems.push(
            'The key must use lowercase letters, digits, dots, dashes or underscores (1–120 characters, starting with a letter or digit).'
        )
    }
    if (input.name.trim() === '' || input.name.trim().length > 200) {
        problems.push(
            'The name is required and must be at most 200 characters.'
        )
    }
    if (input.description.length > 4000) {
        problems.push('The description must be at most 4000 characters.')
    }
    const actualKind = valueKindOf(input.value)
    if (actualKind !== input.kind) {
        problems.push(
            `A ${input.kind} flag needs a ${input.kind} value (received ${actualKind ?? 'an unsupported value'}).`
        )
    }
    if (!Number.isInteger(input.priority)) {
        problems.push('The priority must be an integer.')
    }
    if (
        !Number.isInteger(input.rolloutPercentage) ||
        input.rolloutPercentage < 0 ||
        input.rolloutPercentage > 100
    ) {
        problems.push(
            'The rollout must be a whole percentage between 0 and 100.'
        )
    }
    return problems
}

export function toFeatureFlag(record: FeatureFlagRecord): FeatureFlag {
    return {
        id: record.id,
        key: record.key,
        name: record.name,
        description: record.description,
        kind: record.kind,
        value: record.value,
        enabled: record.enabled,
        scopeKind: record.scopeKind,
        scopeRef: record.scopeRef,
        projectId: record.projectId,
        environmentId: record.environmentId,
        serviceId: record.serviceId,
        priority: record.priority,
        rolloutPercentage: record.rolloutPercentage,
        rowVersion: record.rowVersion,
        createdBy: record.createdBy,
        updatedBy: record.updatedBy,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
    }
}

/** The evaluator's narrow view of a row; disabled rows are included on purpose. */
export function toFeatureFlagCandidate(
    record: FeatureFlagRecord
): FeatureFlagCandidate {
    return {
        id: record.id,
        key: record.key,
        kind: record.kind,
        value: record.value,
        enabled: record.enabled,
        scopeKind: record.scopeKind,
        scopeRef: record.scopeRef,
        projectId: record.projectId,
        environmentId: record.environmentId,
        serviceId: record.serviceId,
        priority: record.priority,
        rolloutPercentage: record.rolloutPercentage,
        updatedAt: record.updatedAt,
    }
}

export function toFeatureFlagSnapshot(
    record: FeatureFlagRecord
): FeatureFlagSnapshot {
    return {
        key: record.key,
        name: record.name,
        description: record.description,
        kind: record.kind,
        value: record.value,
        enabled: record.enabled,
        scopeKind: record.scopeKind,
        scopeRef: record.scopeRef,
        projectId: record.projectId,
        environmentId: record.environmentId,
        serviceId: record.serviceId,
        priority: record.priority,
        rolloutPercentage: record.rolloutPercentage,
        rowVersion: record.rowVersion,
        updatedAt: record.updatedAt,
    }
}

export function toFeatureFlagEvent(
    record: FeatureFlagEventRecord
): FeatureFlagEvent {
    return {
        id: record.id,
        flagId: record.flagId,
        action: record.action,
        actorId: record.actorId,
        before: record.before,
        after: record.after,
        note: record.note,
        createdAt: record.createdAt,
    }
}

function sameJson(left: FeatureFlagValue, right: FeatureFlagValue): boolean {
    return JSON.stringify(left) === JSON.stringify(right)
}

function sameScope(left: FeatureFlagRecord, right: FeatureFlagRecord): boolean {
    return (
        left.scopeKind === right.scopeKind &&
        left.scopeRef === right.scopeRef &&
        left.projectId === right.projectId &&
        left.environmentId === right.environmentId &&
        left.serviceId === right.serviceId
    )
}

/**
 * The audit action for a real before/after pair. The order names the most
 * consequential change first, so one event still says what happened when a write
 * touched several fields.
 */
export function eventActionFor(
    before: FeatureFlagRecord,
    after: FeatureFlagRecord
): FeatureFlagEventAction {
    if (!sameScope(before, after)) return 'scope_changed'
    if (before.kind !== after.kind || !sameJson(before.value, after.value)) {
        return 'value_changed'
    }
    if (before.rolloutPercentage !== after.rolloutPercentage) {
        return 'rollout_changed'
    }
    if (before.enabled !== after.enabled) {
        return after.enabled ? 'enabled' : 'disabled'
    }
    return 'updated'
}

// ── Scheduled changes, approvals and delegations ─────────────────────────────

export type FeatureFlagScheduleRecord = {
    readonly id: string
    readonly organizationId: string
    readonly flagId: string
    readonly flagScopeKind: FeatureFlagScopeKind
    readonly scopeRef: string
    readonly patch: FeatureFlagSchedulePatch
    readonly baseRowVersion: number
    readonly scheduledFor: string
    readonly status: FeatureFlagScheduleStatus
    readonly requestedBy: string
    readonly approvedBy: string | null
    readonly approvedAt: string | null
    readonly appliedAt: string | null
    readonly appliedBy: string | null
    readonly failureCode: FeatureFlagScheduleFailureCode | null
    readonly failureReason: string | null
    readonly cancelledBy: string | null
    readonly cancelledAt: string | null
    readonly cancelNote: string
    readonly note: string
    readonly createdAt: string
    readonly updatedAt: string
}

export type FeatureFlagChangeApprovalRecord = {
    readonly id: string
    readonly organizationId: string
    readonly scheduleId: string
    readonly approverId: string
    readonly decision: 'approved' | 'rejected'
    readonly reason: string
    readonly delegationId: string | null
    readonly decidedAt: string
}

export type FeatureFlagApprovalDelegationRecord = {
    readonly id: string
    readonly organizationId: string
    readonly delegatorId: string
    readonly delegateId: string
    readonly scopeKind: FeatureFlagDelegationScopeKind
    readonly flagId: string | null
    readonly startsAt: string
    readonly expiresAt: string
    readonly revokedAt: string | null
    readonly revokedBy: string | null
    readonly note: string
    readonly createdBy: string
    readonly createdAt: string
    readonly updatedAt: string
}

export type FeatureFlagScheduleCreateRecordInput = {
    readonly flagId: string
    readonly flagScopeKind: FeatureFlagScopeKind
    readonly scopeRef: string
    readonly patch: FeatureFlagSchedulePatch
    readonly baseRowVersion: number
    readonly scheduledFor: string
    readonly requestedBy: string
    readonly note: string
    readonly status: 'pending_approval'
}

export type FeatureFlagDelegationCreateRecordInput = {
    readonly delegatorId: string
    readonly delegateId: string
    readonly scopeKind: FeatureFlagDelegationScopeKind
    readonly flagId: string | null
    readonly startsAt: string
    readonly expiresAt: string
    readonly note: string
    readonly createdBy: string
}

export type FeatureFlagScheduleDecisionRecordInput = {
    readonly approverId: string
    readonly decision: 'approved' | 'rejected'
    readonly reason: string
    readonly delegationId: string | null
    readonly decidedAt: string
}

export type FeatureFlagScheduleDecisionOutcome =
    | { readonly kind: 'updated'; readonly schedule: FeatureFlagScheduleRecord }
    | {
          readonly kind: 'idempotent'
          readonly schedule: FeatureFlagScheduleRecord
      }
    | {
          readonly kind: 'conflict'
          readonly schedule: FeatureFlagScheduleRecord
      }
    | { readonly kind: 'not_found' }

export type FeatureFlagScheduleCancelOutcome =
    | { readonly kind: 'updated'; readonly schedule: FeatureFlagScheduleRecord }
    | {
          readonly kind: 'conflict'
          readonly schedule: FeatureFlagScheduleRecord
      }
    | { readonly kind: 'not_found' }

export type FeatureFlagDueOutcome =
    | {
          readonly kind: 'applied'
          readonly organizationId: string
          readonly schedule: FeatureFlagScheduleRecord
          readonly flag: FeatureFlagRecord
      }
    | {
          readonly kind: 'refused'
          readonly organizationId: string
          readonly schedule: FeatureFlagScheduleRecord
          readonly code: FeatureFlagScheduleFailureCode
          readonly reason: string
      }
    | {
          readonly kind: 'pending_approval'
          readonly organizationId: string
          readonly schedule: FeatureFlagScheduleRecord
          readonly code: 'flag_change_pending_approval'
      }
    | { readonly kind: 'not_due' }
    | { readonly kind: 'not_found' }

export type FeatureFlagApprovalAuthority = {
    readonly allowed: boolean
    readonly direct: boolean
    readonly delegationId: string | null
}

export function isApproverRole(role: string | null | undefined): boolean {
    return role === 'superAdmin' || role === 'admin'
}

/** Direct platform authority requires the platform role and no active ban. */
export function hasDirectApprovalAuthority(user: {
    readonly role: string | null
    readonly banned: boolean | null
}): boolean {
    return isApproverRole(user.role) && user.banned !== true
}

export function isDelegationActiveAt(
    delegation: Pick<
        FeatureFlagApprovalDelegationRecord,
        'startsAt' | 'expiresAt' | 'revokedAt' | 'scopeKind' | 'flagId'
    >,
    flagId: string,
    at: Date
): boolean {
    if (delegation.revokedAt !== null) return false
    const atMs = at.getTime()
    if (Date.parse(delegation.startsAt) > atMs) return false
    if (Date.parse(delegation.expiresAt) <= atMs) return false
    return (
        delegation.scopeKind === 'organization' || delegation.flagId === flagId
    )
}

export type MergeScheduledPatchResult =
    | { readonly ok: true; readonly next: FeatureFlagRecord }
    | { readonly ok: false; readonly reason: string }

/** Merge a delayed patch onto a fresh row and run the same field rules as update. */
export function mergeScheduledPatch(
    current: FeatureFlagRecord,
    patch: FeatureFlagSchedulePatch
): MergeScheduledPatchResult {
    const next: FeatureFlagRecord = {
        ...current,
        name: patch.name ?? current.name,
        description: patch.description ?? current.description,
        kind: patch.kind ?? current.kind,
        value: patch.value ?? current.value,
        enabled: patch.enabled ?? current.enabled,
        priority: patch.priority ?? current.priority,
        rolloutPercentage: patch.rolloutPercentage ?? current.rolloutPercentage,
    }
    const problems = validateFeatureFlagFields({
        key: current.key,
        name: next.name,
        description: next.description,
        kind: next.kind,
        value: next.value,
        priority: next.priority,
        rolloutPercentage: next.rolloutPercentage,
    })
    if (problems.length > 0) return { ok: false, reason: problems.join(' ') }
    return { ok: true, next }
}

export function toFeatureFlagSchedule(
    record: FeatureFlagScheduleRecord
): FeatureFlagSchedule {
    return {
        id: record.id,
        flagId: record.flagId,
        flagScopeKind: record.flagScopeKind,
        scopeRef: record.scopeRef,
        patch: record.patch,
        baseRowVersion: record.baseRowVersion,
        scheduledFor: record.scheduledFor,
        status: record.status,
        requestedBy: record.requestedBy,
        approvedBy: record.approvedBy,
        approvedAt: record.approvedAt,
        appliedAt: record.appliedAt,
        appliedBy: record.appliedBy,
        failureCode: record.failureCode,
        failureReason: record.failureReason,
        cancelledBy: record.cancelledBy,
        cancelledAt: record.cancelledAt,
        cancelNote: record.cancelNote,
        note: record.note,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
    }
}

export function toFeatureFlagDelegation(
    record: FeatureFlagApprovalDelegationRecord
): FeatureFlagApprovalDelegation {
    return {
        id: record.id,
        delegatorId: record.delegatorId,
        delegateId: record.delegateId,
        scopeKind: record.scopeKind,
        flagId: record.flagId,
        startsAt: record.startsAt,
        expiresAt: record.expiresAt,
        revokedAt: record.revokedAt,
        revokedBy: record.revokedBy,
        note: record.note,
        createdBy: record.createdBy,
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
    }
}
