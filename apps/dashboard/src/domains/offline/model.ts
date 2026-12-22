/**
 * Pure view model for the offline action ledger: status words and tones,
 * per-action summaries, expiry labels, retry/remove eligibility and the
 * conflict checks replay uses against fresh target state. No React, no IO.
 */

import type {
    OutboxStatus,
    OutboxItem,
    CommentCreatePayload,
} from '@/lib/offline/outbox'

import { OFFLINE_OUTBOX_COPY, outboxActionLabel } from './copy'

export type OutboxTone = 'live' | 'motion' | 'fault' | 'idle'

export interface OutboxStatusMark {
    readonly tone: OutboxTone
    readonly word: string
}

export const OUTBOX_STATUS_MARKS: Record<OutboxStatus, OutboxStatusMark> = {
    queued: { tone: 'idle', word: OFFLINE_OUTBOX_COPY.pendingStatusWord },
    inflight: { tone: 'motion', word: OFFLINE_OUTBOX_COPY.sendingStatusWord },
    retrying: { tone: 'motion', word: OFFLINE_OUTBOX_COPY.retryingStatusWord },
    failed: { tone: 'fault', word: OFFLINE_OUTBOX_COPY.failedStatusWord },
    expired: { tone: 'idle', word: OFFLINE_OUTBOX_COPY.expiredStatusWord },
    conflict: { tone: 'fault', word: OFFLINE_OUTBOX_COPY.conflictStatusWord },
    succeeded: { tone: 'live', word: OFFLINE_OUTBOX_COPY.succeededStatusWord },
}

export function outboxStatusMark(status: OutboxStatus): OutboxStatusMark {
    return OUTBOX_STATUS_MARKS[status]
}

export function canRetryOutboxStatus(status: OutboxStatus): boolean {
    return status === 'failed' || status === 'conflict'
}

export function canRemoveOutboxStatus(status: OutboxStatus): boolean {
    return status !== 'inflight'
}

const COMMENT_EXCERPT_LENGTH = 60

function excerpt(text: string, maxLength = COMMENT_EXCERPT_LENGTH): string {
    const collapsed = text.replace(/\s+/g, ' ').trim()
    if (collapsed.length <= maxLength) return collapsed
    return `${collapsed.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`
}

/** One line naming what the queued action will do, with no secrets. */
export function outboxItemSummary(item: OutboxItem): string {
    switch (item.kind) {
        case 'comment.create':
            return `Comment on ${item.payload.resourceKind} ${item.payload.resourceId}: “${excerpt(item.payload.body)}”`
        case 'approval.decide':
            return `${item.payload.decision === 'approve' ? 'Approve' : 'Deny'} approval request ${item.payload.approvalId}`
        case 'incident.ack':
            return `Acknowledge incident ${item.payload.incidentId}`
    }
}

export function outboxExpiryLabel(
    item: Pick<OutboxItem, 'expiresAt' | 'status'>,
    now: number
): string {
    if (item.status === 'expired') return OFFLINE_OUTBOX_COPY.expiredStatusWord
    const expiresAt = Date.parse(item.expiresAt)
    if (Number.isNaN(expiresAt)) return 'Expiry unknown'
    if (expiresAt <= now) return OFFLINE_OUTBOX_COPY.expiredStatusWord
    return `Expires ${new Date(expiresAt).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

export interface OutboxItemView {
    readonly id: string
    readonly kind: OutboxItem['kind']
    readonly actionLabel: string
    readonly summary: string
    readonly status: OutboxStatus
    readonly statusWord: string
    readonly statusTone: OutboxTone
    readonly expiryLabel: string
    readonly attempts: number
    readonly attemptsLabel: string | null
    readonly idempotencyLabel: string
    readonly lastError: string | null
    readonly notApplied: boolean
    readonly canRetry: boolean
    readonly canRemove: boolean
}

export function outboxItemView(item: OutboxItem, now: number): OutboxItemView {
    const expiresAt = Date.parse(item.expiresAt)
    const effectivelyExpired =
        (item.status === 'queued' ||
            item.status === 'retrying' ||
            item.status === 'inflight') &&
        (Number.isNaN(expiresAt) || expiresAt <= now)
    const status: OutboxStatus = effectivelyExpired ? 'expired' : item.status
    const mark = outboxStatusMark(status)
    const lastError = effectivelyExpired
        ? OFFLINE_OUTBOX_COPY.expiredDetail
        : item.lastError
    return {
        id: item.id,
        kind: item.kind,
        actionLabel: outboxActionLabel(item.kind),
        summary: outboxItemSummary(item),
        status,
        statusWord: mark.word,
        statusTone: mark.tone,
        expiryLabel: outboxExpiryLabel(
            { expiresAt: item.expiresAt, status },
            now
        ),
        attempts: item.attempts,
        attemptsLabel:
            item.attempts > 0 && status !== 'queued'
                ? OFFLINE_OUTBOX_COPY.attempts(item.attempts)
                : null,
        idempotencyLabel: OFFLINE_OUTBOX_COPY.idempotencyLabel(
            item.idempotencyKey
        ),
        lastError,
        notApplied: status !== 'succeeded',
        canRetry: canRetryOutboxStatus(status),
        canRemove: canRemoveOutboxStatus(status),
    }
}

export function outboxItemsView(
    items: readonly OutboxItem[],
    now: number
): readonly OutboxItemView[] {
    return items.map((item) => outboxItemView(item, now))
}

export interface OutboxSummary {
    readonly total: number
    readonly queued: number
    readonly inflight: number
    readonly retrying: number
    readonly failed: number
    readonly expired: number
    readonly conflict: number
    readonly succeeded: number
}

export function outboxSummary(items: readonly OutboxItem[]): OutboxSummary {
    const summary = {
        total: items.length,
        queued: 0,
        inflight: 0,
        retrying: 0,
        failed: 0,
        expired: 0,
        conflict: 0,
        succeeded: 0,
    } satisfies OutboxSummary
    const counts = { ...summary }
    for (const item of items) counts[item.status] += 1
    return counts
}

// ── Fresh-read conflict checks used by replay ──────────────────────────────

export interface ApprovalTargetState {
    readonly status?: string | null
    readonly expired?: boolean | null
    readonly expiresAt?: string | null
}

/** Conflict reason for a fresh approval-list read, or `null` when still decidable. */
export function approvalTargetConflict(
    target: ApprovalTargetState | undefined,
    now: number
): string | null {
    if (target === undefined) {
        return 'The approval request is no longer in the pending list.'
    }
    const status = target.status ?? 'pending'
    if (status !== 'pending') {
        return `The approval request is no longer pending (status: ${status}).`
    }
    if (target.expired === true) {
        return 'The approval request expired while this decision was queued.'
    }
    if (target.expiresAt !== undefined && target.expiresAt !== null) {
        const expiresAt = Date.parse(target.expiresAt)
        if (!Number.isNaN(expiresAt) && expiresAt <= now) {
            return 'The approval request expired while this decision was queued.'
        }
    }
    return null
}

export interface IncidentTargetState {
    readonly state: 'open' | 'resolved'
    readonly acknowledgedAt: string | null
}

/** Conflict reason for a fresh incident read, or `null` when still ackable. */
export function incidentTargetConflict(
    target: IncidentTargetState | undefined
): string | null {
    if (target === undefined) return 'The incident could not be found.'
    if (target.state !== 'open') {
        return 'The incident closed while this acknowledgement was queued.'
    }
    if (target.acknowledgedAt !== null) {
        return 'The incident was already acknowledged while this acknowledgement was queued.'
    }
    return null
}

export interface CommentTargetThread {
    readonly items: readonly { readonly body: string }[]
}

/** Conflict reason for a fresh thread read, or `null` when the comment is new. */
export function commentTargetConflict(
    payload: Pick<CommentCreatePayload, 'body'>,
    thread: CommentTargetThread
): string | null {
    const body = payload.body.trim()
    if (thread.items.some((item) => item.body.trim() === body)) {
        return 'An identical comment is already in this thread; it was not posted again.'
    }
    return null
}
