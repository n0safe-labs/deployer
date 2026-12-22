import { describe, expect, it } from 'vitest'

import type { OutboxItem, OutboxStatus } from '@/lib/offline/outbox'

import { OFFLINE_OUTBOX_COPY } from './copy'
import {
    approvalTargetConflict,
    canRemoveOutboxStatus,
    canRetryOutboxStatus,
    commentTargetConflict,
    incidentTargetConflict,
    outboxExpiryLabel,
    outboxItemSummary,
    outboxItemView,
    outboxItemsView,
    outboxStatusMark,
    outboxSummary,
} from './model'

const NOW = Date.parse('2026-12-22T12:00:00.000Z')
const CREATED = '2026-12-22T11:00:00.000Z'
const EXPIRES = '2026-12-22T13:00:00.000Z'

function commentItem(overrides: Partial<OutboxItem> = {}): OutboxItem {
    return {
        id: 'ob_1',
        kind: 'comment.create',
        payload: {
            projectId: 'proj-1',
            resourceKind: 'service',
            resourceId: 'svc-1',
            body: 'Ship the fix to production today',
        },
        idempotencyKey: 'idem_0123456789abcdef',
        createdAt: CREATED,
        expiresAt: EXPIRES,
        attempts: 0,
        status: 'queued',
        lastError: null,
        ...overrides,
    } as OutboxItem
}

describe('outbox status marks', () => {
    it('gives every status a word and a non-colour-only tone', () => {
        const expected: Record<OutboxStatus, { tone: string; word: string }> = {
            queued: { tone: 'idle', word: 'Queued' },
            inflight: { tone: 'motion', word: 'Sending' },
            retrying: { tone: 'motion', word: 'Retrying' },
            failed: { tone: 'fault', word: 'Failed' },
            expired: { tone: 'idle', word: 'Expired' },
            conflict: { tone: 'fault', word: 'Conflict' },
            succeeded: { tone: 'live', word: 'Sent' },
        }
        for (const status of Object.keys(expected) as OutboxStatus[]) {
            const mark = outboxStatusMark(status)
            expect(mark.word).toBe(expected[status].word)
            expect(mark.tone).toBe(expected[status].tone)
            expect(mark.word.trim()).not.toBe('')
        }
    })

    it('only retries failed/conflict items and never removes an in-flight item', () => {
        expect(canRetryOutboxStatus('failed')).toBe(true)
        expect(canRetryOutboxStatus('conflict')).toBe(true)
        expect(canRetryOutboxStatus('queued')).toBe(false)
        expect(canRetryOutboxStatus('expired')).toBe(false)
        expect(canRetryOutboxStatus('succeeded')).toBe(false)
        expect(canRemoveOutboxStatus('inflight')).toBe(false)
        expect(canRemoveOutboxStatus('queued')).toBe(true)
        expect(canRemoveOutboxStatus('succeeded')).toBe(true)
    })
})

describe('outbox item views', () => {
    it('summarizes each safe action without exposing extra data', () => {
        expect(outboxItemSummary(commentItem())).toContain(
            'Comment on service svc-1'
        )
        expect(outboxItemSummary(commentItem())).toContain('Ship the fix')
        expect(
            outboxItemSummary({
                ...commentItem(),
                kind: 'approval.decide',
                payload: {
                    approvalId: 'approval-1',
                    decision: 'approve',
                },
            } as OutboxItem)
        ).toBe('Approve approval request approval-1')
        expect(
            outboxItemSummary({
                ...commentItem(),
                kind: 'incident.ack',
                payload: { incidentId: 'inc-1' },
            } as OutboxItem)
        ).toBe('Acknowledge incident inc-1')
    })

    it('labels expiry and treats expired-by-clock active items as expired', () => {
        const item = commentItem()
        expect(outboxExpiryLabel(item, NOW)).toBe(
            'Expires 2026-12-22 13:00 UTC'
        )
        expect(outboxExpiryLabel(item, NOW + 2 * 60 * 60 * 1000)).toBe(
            'Expired'
        )
        const expiredView = outboxItemView(item, NOW + 2 * 60 * 60 * 1000)
        expect(expiredView).toMatchObject({
            status: 'expired',
            statusWord: 'Expired',
            statusTone: 'idle',
            notApplied: true,
            canRetry: false,
            canRemove: true,
            lastError: OFFLINE_OUTBOX_COPY.expiredDetail,
        })
    })

    it('exposes honest not-applied state and retry/remove eligibility', () => {
        const queued = outboxItemView(commentItem(), NOW)
        expect(queued).toMatchObject({
            statusWord: 'Queued',
            statusTone: 'idle',
            notApplied: true,
            canRetry: false,
            canRemove: true,
            attemptsLabel: null,
        })
        expect(queued.idempotencyLabel).toContain('idem_0123456789abcdef')
        expect(queued.actionLabel).toBe('Post comment')

        const retrying = outboxItemView(
            commentItem({
                status: 'retrying',
                attempts: 2,
                lastError: 'Timeout',
            }),
            NOW
        )
        expect(retrying).toMatchObject({
            statusWord: 'Retrying',
            statusTone: 'motion',
            notApplied: true,
            attemptsLabel: '2 of 3 attempts',
            lastError: 'Timeout',
            canRetry: false,
        })

        const conflict = outboxItemView(
            commentItem({ status: 'conflict', lastError: 'Target changed' }),
            NOW
        )
        expect(conflict).toMatchObject({
            statusWord: 'Conflict',
            statusTone: 'fault',
            notApplied: true,
            canRetry: true,
            canRemove: true,
            lastError: 'Target changed',
        })

        const sent = outboxItemView(
            commentItem({ status: 'succeeded', attempts: 1 }),
            NOW
        )
        expect(sent).toMatchObject({
            statusWord: 'Sent',
            statusTone: 'live',
            notApplied: false,
            canRetry: false,
            canRemove: true,
            attemptsLabel: '1 of 3 attempts',
        })

        const inflight = outboxItemView(
            commentItem({ status: 'inflight' }),
            NOW
        )
        expect(inflight.canRemove).toBe(false)
        expect(inflight.statusTone).toBe('motion')
    })

    it('counts every ledger status and maps items in order', () => {
        const items: OutboxItem[] = [
            commentItem({ id: 'a', status: 'queued' }),
            commentItem({ id: 'b', status: 'inflight' }),
            commentItem({ id: 'c', status: 'retrying' }),
            commentItem({ id: 'd', status: 'failed' }),
            commentItem({ id: 'e', status: 'expired' }),
            commentItem({ id: 'f', status: 'conflict' }),
            commentItem({ id: 'g', status: 'succeeded' }),
            commentItem({ id: 'h', status: 'succeeded' }),
        ]
        expect(outboxSummary(items)).toEqual({
            total: 8,
            queued: 1,
            inflight: 1,
            retrying: 1,
            failed: 1,
            expired: 1,
            conflict: 1,
            succeeded: 2,
        })
        expect(outboxItemsView(items, NOW).map((view) => view.id)).toEqual([
            'a',
            'b',
            'c',
            'd',
            'e',
            'f',
            'g',
            'h',
        ])
        expect(outboxSummary([]).total).toBe(0)
    })
})

describe('fresh-read conflict checks', () => {
    it('conflicts an approval unless a fresh read finds it pending and unexpired', () => {
        expect(
            approvalTargetConflict(
                { status: 'pending', expiresAt: '2026-12-22T13:00:00.000Z' },
                NOW
            )
        ).toBeNull()
        expect(approvalTargetConflict(undefined, NOW)).toContain(
            'no longer in the pending list'
        )
        expect(approvalTargetConflict({ status: 'approved' }, NOW)).toContain(
            'no longer pending'
        )
        expect(
            approvalTargetConflict({ status: 'pending', expired: true }, NOW)
        ).toContain('expired')
        expect(
            approvalTargetConflict(
                { status: 'pending', expiresAt: '2026-12-22T11:59:59.000Z' },
                NOW
            )
        ).toContain('expired')
    })

    it('conflicts an incident acknowledgement when closed or already acknowledged', () => {
        expect(
            incidentTargetConflict({ state: 'open', acknowledgedAt: null })
        ).toBeNull()
        expect(
            incidentTargetConflict({ state: 'resolved', acknowledgedAt: null })
        ).toContain('closed')
        expect(
            incidentTargetConflict({
                state: 'open',
                acknowledgedAt: '2026-12-22T11:30:00.000Z',
            })
        ).toContain('already acknowledged')
        expect(incidentTargetConflict(undefined)).toContain(
            'could not be found'
        )
    })

    it('conflicts a comment replay when an identical body is already in the thread', () => {
        expect(
            commentTargetConflict(
                { body: 'Ship it' },
                { items: [{ body: 'Other' }, { body: '  Ship it  ' }] }
            )
        ).toContain('identical comment')
        expect(
            commentTargetConflict(
                { body: 'Ship it' },
                { items: [{ body: 'Other' }] }
            )
        ).toBeNull()
    })
})

describe('offline outbox copy', () => {
    it('explains that deploy/rollback/delete stay online-only and nothing is applied early', () => {
        expect(OFFLINE_OUTBOX_COPY.onlineOnlyNotice).toMatch(/deploy/i)
        expect(OFFLINE_OUTBOX_COPY.onlineOnlyNotice).toMatch(/rollback/i)
        expect(OFFLINE_OUTBOX_COPY.onlineOnlyNotice).toMatch(/delete/i)
        expect(OFFLINE_OUTBOX_COPY.onlineOnlyNotice).toMatch(/never queued/i)
        expect(OFFLINE_OUTBOX_COPY.notAppliedNotice).toMatch(/not applied/i)
        expect(
            OFFLINE_OUTBOX_COPY.queuedNotApplied('comment.create', false)
        ).toMatch(/Post comment/)
        expect(
            OFFLINE_OUTBOX_COPY.queuedNotApplied('comment.create', true)
        ).toMatch(/already queued/)
        expect(OFFLINE_OUTBOX_COPY.attempts(1)).toBe('1 of 3 attempts')
    })
})
