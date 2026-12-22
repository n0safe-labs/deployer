import type {
    AccessReviewExtensionAssignment,
    AccessReviewExtensionAssignmentCreate,
    AccessReviewExtensionLockReason,
    AccessReviewExtensionReminderSettings,
    AccessReviewExtensionReminderSettingsUpdate,
    AccessReviewExtensionReviewerItem,
    AccessReviewExtensionReviewerSession,
} from '@deployer/bff-contracts/modules/access-review/access-review'

import { ACCESS_REVIEW_EXTENSION_COPY } from './copy'

/**
 * Pure view-model/validation helpers for the access-review reminder and
 * reviewer-access screens. No React, so every rule has a Node spec.
 */

export interface ReminderSettingsForm {
    readonly enabled: boolean
    readonly cadenceHours: string
    readonly maxRemindersPerCampaign: string
}

export function reminderSettingsFormFromView(
    view: AccessReviewExtensionReminderSettings | undefined
): ReminderSettingsForm {
    if (view === undefined) {
        return {
            enabled: false,
            cadenceHours: '24',
            maxRemindersPerCampaign: '5',
        }
    }
    return {
        enabled: view.enabled,
        cadenceHours: String(view.cadenceHours),
        maxRemindersPerCampaign: String(view.maxRemindersPerCampaign),
    }
}

export interface ReminderSettingsFormErrors {
    readonly cadenceHours?: string
    readonly maxRemindersPerCampaign?: string
}

export type ReminderSettingsParseResult =
    | {
          readonly ok: true
          readonly value: AccessReviewExtensionReminderSettingsUpdate
      }
    | {
          readonly ok: false
          readonly errors: ReminderSettingsFormErrors
      }

export function reminderSettingsUpdateFromForm(
    form: ReminderSettingsForm
): ReminderSettingsParseResult {
    const errors: {
        cadenceHours?: string
        maxRemindersPerCampaign?: string
    } = {}
    const cadence = Number(form.cadenceHours.trim())
    if (
        form.cadenceHours.trim() === '' ||
        !Number.isInteger(cadence) ||
        cadence < 1 ||
        cadence > 168
    ) {
        errors.cadenceHours =
            ACCESS_REVIEW_EXTENSION_COPY.reminderSettings.errors.cadence
    }
    const max = Number(form.maxRemindersPerCampaign.trim())
    if (
        form.maxRemindersPerCampaign.trim() === '' ||
        !Number.isInteger(max) ||
        max < 1 ||
        max > 20
    ) {
        errors.maxRemindersPerCampaign =
            ACCESS_REVIEW_EXTENSION_COPY.reminderSettings.errors.max
    }
    if (Object.keys(errors).length > 0) {
        return { ok: false, errors }
    }
    return {
        ok: true,
        value: {
            enabled: form.enabled,
            cadenceHours: cadence,
            maxRemindersPerCampaign: max,
        },
    }
}

export function reminderSettingsSourceLabel(
    view: AccessReviewExtensionReminderSettings | undefined
): string {
    return view?.configured === true
        ? ACCESS_REVIEW_EXTENSION_COPY.reminderSettings.configured
        : ACCESS_REVIEW_EXTENSION_COPY.reminderSettings.defaults
}

export function reminderSettingsUpdatedLabel(
    view: AccessReviewExtensionReminderSettings | undefined
): string {
    if (
        view === undefined ||
        view.updatedAt === null ||
        view.updatedBy === null
    ) {
        return ACCESS_REVIEW_EXTENSION_COPY.reminderSettings.neverUpdated
    }
    return ACCESS_REVIEW_EXTENSION_COPY.reminderSettings.updated(
        view.updatedBy,
        view.updatedAt
    )
}

// ── Reviewer assignments ─────────────────────────────────────────────────────

export const REVIEWER_TTL_VALUES = ['24', '48', '72', '168'] as const
export type ReviewerTtlValue = (typeof REVIEWER_TTL_VALUES)[number]

export const REVIEWER_TTL_OPTIONS: readonly {
    readonly value: ReviewerTtlValue
    readonly label: string
}[] = REVIEWER_TTL_VALUES.map((value) => ({
    value,
    label: ACCESS_REVIEW_EXTENSION_COPY.assignments.ttlLabels[value],
}))

export interface ReviewerAssignmentForm {
    readonly reviewerUserId: string
    readonly expiresInHours: string
}

export type ReviewerAssignmentParseResult =
    | {
          readonly ok: true
          readonly value: AccessReviewExtensionAssignmentCreate
      }
    | { readonly ok: false; readonly reason: string }

export function reviewerAssignmentCreateFromForm(
    form: ReviewerAssignmentForm
): ReviewerAssignmentParseResult {
    const reviewerUserId = form.reviewerUserId.trim()
    if (reviewerUserId === '') {
        return {
            ok: false,
            reason: ACCESS_REVIEW_EXTENSION_COPY.assignments.errors.reviewer,
        }
    }
    const hours = Number(form.expiresInHours)
    if (
        !REVIEWER_TTL_VALUES.includes(
            form.expiresInHours as ReviewerTtlValue
        ) ||
        !Number.isInteger(hours)
    ) {
        return {
            ok: false,
            reason: ACCESS_REVIEW_EXTENSION_COPY.assignments.errors.ttl,
        }
    }
    return {
        ok: true,
        value: { reviewerUserId, expiresInHours: hours },
    }
}

export function reviewerAssignmentStatusLabel(status: string): string {
    switch (status) {
        case 'active':
            return ACCESS_REVIEW_EXTENSION_COPY.assignments.statusLabels.active
        case 'expired':
            return ACCESS_REVIEW_EXTENSION_COPY.assignments.statusLabels.expired
        case 'revoked':
            return ACCESS_REVIEW_EXTENSION_COPY.assignments.statusLabels.revoked
        default:
            return status
    }
}

export function reviewerAssignmentExpiryLabel(
    expiresAt: string,
    now: Date = new Date()
): string {
    const at = Date.parse(expiresAt)
    if (!Number.isFinite(at)) {
        return ACCESS_REVIEW_EXTENSION_COPY.assignments.expiry.unknown
    }
    const diff = at - now.getTime()
    if (diff <= 0)
        return ACCESS_REVIEW_EXTENSION_COPY.assignments.expiry.expired
    const hours = Math.ceil(diff / (60 * 60 * 1000))
    if (hours < 24) {
        return ACCESS_REVIEW_EXTENSION_COPY.assignments.expiry.hours(hours)
    }
    const days = Math.ceil(hours / 24)
    return ACCESS_REVIEW_EXTENSION_COPY.assignments.expiry.days(days)
}

export function assignmentIsRevocable(
    assignment: Pick<AccessReviewExtensionAssignment, 'status'>,
    canWrite: boolean
): boolean {
    return canWrite && assignment.status === 'active'
}

// ── Reviewer token screen ────────────────────────────────────────────────────

export function normalizeReviewerTokenInput(raw: string): string | null {
    const token = raw.trim()
    if (token.length < 16 || token.length > 512) return null
    return token
}

export function reviewerSessionLockText(
    reason: AccessReviewExtensionLockReason | null
): string | null {
    switch (reason) {
        case 'campaign_not_active':
            return ACCESS_REVIEW_EXTENSION_COPY.reviewer.lockedCampaignNotActive
        case 'due_passed':
            return ACCESS_REVIEW_EXTENSION_COPY.reviewer.lockedDuePassed
        default:
            return null
    }
}

export function reviewerDecisionBlockReason(
    session: Pick<
        AccessReviewExtensionReviewerSession,
        'locked' | 'lockReason'
    >,
    item: Pick<
        AccessReviewExtensionReviewerItem,
        'appliedAt' | 'selfReviewBlocked'
    >
): string | null {
    if (session.locked) {
        return (
            reviewerSessionLockText(session.lockReason) ??
            ACCESS_REVIEW_EXTENSION_COPY.reviewer.lockedCampaignNotActive
        )
    }
    if (item.appliedAt !== null) {
        return ACCESS_REVIEW_EXTENSION_COPY.reviewer.appliedBlocked
    }
    if (item.selfReviewBlocked) {
        return ACCESS_REVIEW_EXTENSION_COPY.reviewer.selfReviewBlocked
    }
    return null
}

/** Display label for why a reviewer decision is blocked (or empty when allowed). */
export function reviewerDecisionBlockLabel(
    session: Pick<
        AccessReviewExtensionReviewerSession,
        'locked' | 'lockReason'
    >,
    item: Pick<
        AccessReviewExtensionReviewerItem,
        'appliedAt' | 'selfReviewBlocked'
    >
): string | null {
    return reviewerDecisionBlockReason(session, item)
}

export function reviewerRevokeBlockedReason(
    item: Pick<
        AccessReviewExtensionReviewerItem,
        'grantKind' | 'revocable' | 'revokeBlockedReason'
    >,
    session: {
        readonly campaign: {
            readonly scope: 'organization' | 'project' | 'role'
        }
    },
    note: string
): string | null {
    if (!item.revocable || item.grantKind === 'platform_role') {
        return (
            item.revokeBlockedReason ??
            ACCESS_REVIEW_EXTENSION_COPY.reviewer.revokeBlockedFallback
        )
    }
    if (session.campaign.scope === 'role' && note.trim() === '') {
        return ACCESS_REVIEW_EXTENSION_COPY.reviewer.noteHint
    }
    return null
}

export function reviewerDecisionLabel(
    decision: AccessReviewExtensionReviewerItem['decision']
): string {
    switch (decision) {
        case 'keep':
            return ACCESS_REVIEW_EXTENSION_COPY.reviewer.decisionLabels.keep
        case 'revoke':
            return ACCESS_REVIEW_EXTENSION_COPY.reviewer.decisionLabels.revoke
        case 'flag':
            return ACCESS_REVIEW_EXTENSION_COPY.reviewer.decisionLabels.flag
        default:
            return ACCESS_REVIEW_EXTENSION_COPY.reviewer.decisionLabels.none
    }
}

export function reviewerGrantSummary(
    item: Pick<
        AccessReviewExtensionReviewerItem,
        'role' | 'roleLabel' | 'scope' | 'scopeId' | 'groupName'
    >
): string {
    const role = item.roleLabel ?? item.role
    const scope =
        item.scope === null
            ? ''
            : item.scope === 'group' && item.groupName !== null
              ? item.groupName
              : item.scopeId === null
                ? item.scope
                : `${item.scope} ${item.scopeId}`
    return scope === '' ? role : `${role} · ${scope}`
}

export function reviewerDraftNoteKey(
    campaignId: string,
    itemId: string
): string {
    return `${campaignId}:${itemId}`
}

export function reviewerProgressText(
    session: Pick<AccessReviewExtensionReviewerSession, 'campaign'>
): string {
    const counts = session.campaign.counts
    return ACCESS_REVIEW_EXTENSION_COPY.reviewer.progress(
        counts.total,
        counts.decided,
        counts.undecided
    )
}

export function reviewerCanSubmitDecision(
    session: Pick<
        AccessReviewExtensionReviewerSession,
        'locked' | 'lockReason'
    >,
    item: Pick<
        AccessReviewExtensionReviewerItem,
        'appliedAt' | 'selfReviewBlocked'
    >,
    decision: 'keep' | 'revoke' | 'flag',
    note: string,
    campaignScope: 'organization' | 'project' | 'role'
): boolean {
    if (reviewerDecisionBlockReason(session, item) !== null) return false
    if (
        decision === 'revoke' &&
        campaignScope === 'role' &&
        note.trim() === ''
    ) {
        return false
    }
    return true
}
