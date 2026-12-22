import { randomBytes, timingSafeEqual } from 'node:crypto'

import type {
    AccessReviewCampaign,
    AccessReviewCounts,
    AccessReviewReviewer,
} from '@deployer/bff-contracts'
import type {
    AccessReviewExtensionReminderSettings,
    AccessReviewExtensionReminderSettingsUpdate,
} from '@deployer/bff-contracts/modules/access-review/access-review'
import type { AccessReviewReviewerAssignmentRow } from '@deployer/schema/global/identity/access-review-extension'
import {
    isValidEmailAddress,
    normalizeRecipients,
} from '@deployer/shared/core/modules/notifications/index'

import { sha256Hex } from './access-review.rules'

/** Effective reminder settings reported when an organization has no persisted row yet. */
export const DEFAULT_REMINDER_SETTINGS = {
    enabled: false,
    cadenceHours: 24,
    maxRemindersPerCampaign: 5,
} as const

export function effectiveReminderSettings(
    organizationId: string,
    row: {
        readonly enabled: boolean
        readonly cadenceHours: number
        readonly maxRemindersPerCampaign: number
        readonly updatedBy: string
        readonly updatedAt: Date
    } | null
): AccessReviewExtensionReminderSettings {
    if (row === null) {
        return {
            organizationId,
            enabled: DEFAULT_REMINDER_SETTINGS.enabled,
            cadenceHours: DEFAULT_REMINDER_SETTINGS.cadenceHours,
            maxRemindersPerCampaign:
                DEFAULT_REMINDER_SETTINGS.maxRemindersPerCampaign,
            configured: false,
            updatedBy: null,
            updatedAt: null,
        }
    }
    return {
        organizationId,
        enabled: row.enabled,
        cadenceHours: row.cadenceHours,
        maxRemindersPerCampaign: row.maxRemindersPerCampaign,
        configured: true,
        updatedBy: row.updatedBy,
        updatedAt: row.updatedAt.toISOString(),
    }
}

export function validateReminderSettingsUpdate(
    input: AccessReviewExtensionReminderSettingsUpdate
): string | null {
    if (
        !Number.isInteger(input.cadenceHours) ||
        input.cadenceHours < 1 ||
        input.cadenceHours > 168
    ) {
        return 'cadenceHours must be an integer between 1 and 168.'
    }
    if (
        !Number.isInteger(input.maxRemindersPerCampaign) ||
        input.maxRemindersPerCampaign < 1 ||
        input.maxRemindersPerCampaign > 20
    ) {
        return 'maxRemindersPerCampaign must be an integer between 1 and 20.'
    }
    return null
}

export function validateReviewerTtlHours(hours: number): string | null {
    if (!Number.isInteger(hours) || hours < 24 || hours > 168) {
        return 'expiresInHours must be an integer between 24 and 168.'
    }
    return null
}

const TOKEN_PREFIX = 'arv_'

/** Generate a fresh reviewer assignment bearer token. Returned once, never stored. */
export function generateReviewerAssignmentToken(): string {
    return `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
}

/** SHA-256 hex digest of the token; the only form persisted. */
export function hashReviewerAssignmentToken(token: string): string {
    return sha256Hex(token.trim())
}

/**
 * Constant-time compare of two SHA-256 hex digests. Lookup already uses the
 * unique hash index; this keeps the final equality check off timing-shaped
 * string comparison too.
 */
export function tokenHashEquals(left: string, right: string): boolean {
    if (!/^[0-9a-f]{64}$/.test(left) || !/^[0-9a-f]{64}$/.test(right)) {
        return false
    }
    return timingSafeEqual(Buffer.from(left, 'hex'), Buffer.from(right, 'hex'))
}

export function assignmentStatusOf(
    row: Pick<AccessReviewReviewerAssignmentRow, 'revokedAt' | 'expiresAt'>,
    now: Date
): 'active' | 'expired' | 'revoked' {
    if (row.revokedAt !== null) return 'revoked'
    if (row.expiresAt.getTime() <= now.getTime()) return 'expired'
    return 'active'
}

/** Stable opaque actor for assignment status (never includes token material). */
export function redactAssignmentToken(
    row: AccessReviewReviewerAssignmentRow,
    now: Date
) {
    return {
        id: row.id,
        campaignId: row.campaignId,
        reviewerUserId: row.reviewerUserId,
        expiresAt: row.expiresAt.toISOString(),
        revokedAt: row.revokedAt?.toISOString() ?? null,
        revokedBy: row.revokedBy ?? null,
        createdBy: row.createdBy,
        createdAt: row.createdAt.toISOString(),
        status: assignmentStatusOf(row, now),
    } as const
}

/** Live capable named reviewers that have a valid email address, deduplicated. */
export function reminderRecipientsOf(
    reviewerUserIds: readonly string[],
    directory: readonly AccessReviewReviewer[]
): readonly string[] {
    const named = new Set(reviewerUserIds)
    const emails = directory
        .filter(
            (member) =>
                named.has(member.id) &&
                member.canReview &&
                isValidEmailAddress(member.email.trim())
        )
        .map((member) => member.email.trim())
    return normalizeRecipients(emails)
}

function dashboardBaseUrl(raw: string | undefined): string {
    const fallback = 'http://web.deployer.localhost'
    if (raw === undefined || raw.trim() === '') return fallback
    try {
        const parsed = new URL(raw.trim())
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return fallback
        }
        return parsed.toString().replace(/\/+$/, '')
    } catch {
        return fallback
    }
}

export type ReminderEmailPayload = {
    readonly subject: string
    readonly text: string
    readonly link: string
}

/**
 * Redacted reminder message: campaign name/id, due date, item counts and link
 * only. No grant snapshots, subject emails/ids, secrets, reviewer tokens or
 * operator free text can enter the body.
 */
export function buildAccessReviewReminderEmail(input: {
    readonly campaign: Pick<
        AccessReviewCampaign,
        'id' | 'name' | 'dueAt' | 'status'
    >
    readonly counts: AccessReviewCounts
    readonly dashboardUrl?: string | undefined
}): ReminderEmailPayload {
    const { campaign, counts } = input
    const link = `${dashboardBaseUrl(input.dashboardUrl)}/access/reviewer?review=${encodeURIComponent(campaign.id)}`
    const due = campaign.dueAt ?? 'No deadline'
    const subject = `Access review reminder: ${campaign.name}`.slice(0, 200)
    const text = [
        'Access review reminder',
        '',
        `Campaign: ${campaign.name}`,
        `Campaign ID: ${campaign.id}`,
        `Due: ${due}`,
        `Items: ${String(counts.total)} total, ${String(counts.decided)} decided, ${String(counts.undecided)} undecided (keep ${String(counts.keep)}, revoke ${String(counts.revoke)}, flag ${String(counts.flag)})`,
        `Review: ${link}`,
    ].join('\n')
    return { subject, text, link }
}

/**
 * Reviewer token decision lock policy (explicit and tested):
 * - non-active campaign -> `campaign_not_active`;
 * - active campaign with `dueAt <= now` -> `due_passed` (soft deadline becomes
 *   a hard lock on the reviewer-token surface; the admin session path keeps
 *   its existing overdue behavior);
 * - otherwise `null` (decisions allowed).
 */
export function reviewerLockReasonOf(
    campaign: Pick<AccessReviewCampaign, 'status' | 'dueAt'>,
    now: Date
): 'campaign_not_active' | 'due_passed' | null {
    if (campaign.status !== 'active') return 'campaign_not_active'
    if (campaign.dueAt !== null) {
        const due = Date.parse(campaign.dueAt)
        if (Number.isFinite(due) && due <= now.getTime()) return 'due_passed'
    }
    return null
}
