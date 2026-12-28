import {
    accessReviewGrantRefSchema,
    accessReviewGrantSnapshotSchema,
    type AccessReviewCampaign,
    type AccessReviewCounts,
    type AccessReviewDetail,
    type AccessReviewItem,
} from '@deployer/bff-contracts'
import type {
    IdentityAccessReviewCampaignRow as AccessReviewCampaignRow,
    IdentityAccessReviewItemRow as AccessReviewItemRow,
} from '@deployer/identity-contracts'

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
    return {
        id: row.id,
        campaignId: row.campaignId,
        subjectUserId: row.subjectUserId,
        subjectLabel: row.subjectLabel,
        grantKind: row.grantKind,
        grantRef: accessReviewGrantRefSchema.parse(row.grantRef),
        grantSnapshot: accessReviewGrantSnapshotSchema.parse(row.grantSnapshot),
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
