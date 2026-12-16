import {
    accessReviewGrantRefSchema,
    accessReviewGrantSnapshotSchema,
    type AccessReviewCampaign,
    type AccessReviewCounts,
    type AccessReviewDetail,
    type AccessReviewItem,
    type AccessReviewReminder,
} from '@deployer/bff-contracts'
import type {
    AccessReviewCampaignRow,
    AccessReviewItemRow,
    AccessReviewReminderRow,
} from '@deployer/schema/global/identity/access-review'

import {
    isOverdue,
    reviewCounts,
    type ReviewItemFacts,
} from './services/access-review.rules'

type DateLike = Date | string

/** Identity and Postgres both hand dates to the BFF; the wire shape is always an ISO instant. */
export function isoOf(value: DateLike): string {
    const date = new Date(value)
    return Number.isNaN(date.getTime())
        ? new Date(0).toISOString()
        : date.toISOString()
}

function isoOrNull(value: DateLike | null): string | null {
    return value === null ? null : isoOf(value)
}

/**
 * One campaign row plus the counters over its items.
 *
 * `overdue` is derived here, not stored: a clock is not a mutation, and a campaign whose deadline
 * passes while the server is down must read as overdue as soon as it answers again.
 */
export function toCampaign(
    row: AccessReviewCampaignRow,
    counts: AccessReviewCounts,
    now: Date
): AccessReviewCampaign {
    return {
        id: row.id,
        organizationId: row.organizationId,
        name: row.name,
        scope: row.scope,
        projectId: row.projectId,
        roleId: row.roleId ?? null,
        roleName: row.roleName ?? null,
        status: row.status,
        recurrence: row.recurrence,
        dueAt: isoOrNull(row.dueAt),
        reviewerUserIds: [...row.reviewerUserIds],
        createdBy: row.createdBy,
        startedAt: isoOrNull(row.startedAt),
        completedAt: isoOrNull(row.completedAt),
        previousCampaignId: row.previousCampaignId,
        nextDueAt: isoOrNull(row.nextDueAt),
        createdAt: isoOf(row.createdAt),
        updatedAt: isoOf(row.updatedAt),
        overdue: isOverdue(row.dueAt, row.status, now),
        counts,
    }
}

/**
 * One frozen grant.
 *
 * The ref and the snapshot are parsed rather than cast: the columns are jsonb written by this
 * module, and a malformed row should fail where it is read, not reach a revoke call with a missing
 * organization id.
 */
export function toItem(row: AccessReviewItemRow): AccessReviewItem {
    // A snapshot frozen before the usage/revocable/groupName fields existed has none of them.
    // Reading it back fills the honest defaults (no recorded activity, still revocable,
    // nothing blocking, no group) instead of failing a campaign that was valid when it was
    // taken; a `platform_role` item can only exist with the fields, so it is never defaulted.
    const snapshot = row.grantSnapshot
    const withUsage = {
        lastUsedAt: null,
        revocable: snapshot.kind !== 'platform_role',
        revokeBlockedReason: null,
        groupName: null,
        ...snapshot,
    }
    return {
        id: row.id,
        campaignId: row.campaignId,
        subjectUserId: row.subjectUserId,
        subjectLabel: row.subjectLabel,
        grantKind: row.grantKind,
        grantRef: accessReviewGrantRefSchema.parse(row.grantRef),
        grantSnapshot: accessReviewGrantSnapshotSchema.parse(withUsage),
        grantKey: row.grantKey,
        decision: row.decision,
        decidedBy: row.decidedBy,
        decidedAt: isoOrNull(row.decidedAt),
        note: row.note,
        appliedAt: isoOrNull(row.appliedAt),
        applyError: row.applyError,
        createdAt: isoOf(row.createdAt),
    }
}

/** The stored item as the counter helper sees it. */
export function factsOf(item: AccessReviewItemRow): ReviewItemFacts {
    return {
        decision: item.decision,
        appliedAt: item.appliedAt,
        applyError: item.applyError,
    }
}

export function countsOf(
    items: readonly AccessReviewItemRow[]
): AccessReviewCounts {
    return reviewCounts(items.map(factsOf))
}

export function toDetail(
    campaign: AccessReviewCampaignRow,
    items: readonly AccessReviewItemRow[],
    now: Date
): AccessReviewDetail {
    return {
        campaign: toCampaign(campaign, countsOf(items), now),
        items: items.map(toItem),
    }
}

/** One persisted reminder attempt; a refusal keeps its named dependency and sentence. */
export function toReminder(row: AccessReviewReminderRow): AccessReviewReminder {
    return {
        id: row.id,
        campaignId: row.campaignId,
        requestedBy: row.requestedBy,
        status: row.status,
        dependency: row.dependency ?? null,
        reason: row.reason,
        createdAt: isoOf(row.createdAt),
    }
}
