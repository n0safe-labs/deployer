import { describe, expect, it } from 'vitest'

import { selectAttentionRows, toQueueItem } from './attention-queue'

import type { AttentionRow } from '../attention-item.model'

const NOW = new Date('2026-12-13T12:00:00.000Z')

const row = (overrides: Partial<AttentionRow> = {}): AttentionRow => ({
    userId: null,
    conditionId: 'deployment:svc-1',
    fingerprint: 'deployment:svc-1:failed:run-1',
    kind: 'deployment',
    sourceType: 'deployment',
    sourceId: 'svc-1',
    projectId: null,
    serviceId: 'svc-1',
    severity: 'blocking',
    title: 'api — last deployment failed',
    detail: 'image pull failed',
    href: '/releases?run=run-1',
    ownerCapability: 'deployment:create',
    firstSeenAt: '2026-12-13T09:00:00.000Z',
    lastSeenAt: '2026-12-13T09:00:00.000Z',
    seenAt: null,
    snoozedUntil: null,
    ownerUserId: null,
    snoozedByUserId: null,
    snoozeReason: null,
    dismissedAt: null,
    resolvedAt: null,
    ...overrides,
})

const approval = row({
    conditionId: 'approval:a1',
    fingerprint: 'approval:a1:0/1',
    kind: 'approval',
    sourceType: 'approval',
    sourceId: 'a1',
    serviceId: null,
    title: 'Approve deployment:create',
    href: '/inbox?approval=a1',
})

describe('toQueueItem', () => {
    it('opens an approval row in its decision sheet', () => {
        const item = toQueueItem(approval, null, NOW)

        expect(item.to).toBe('/inbox?approval=a1')
        expect(item.approvalId).toBe('a1')
        expect(item.quietable).toBe(false)
        expect(item.source).toBe('approvals')
    })

    it('keeps a v2 href and source for an incident', () => {
        const item = toQueueItem(
            row({
                conditionId: 'incident:service:svc-1',
                fingerprint: 'incident:service:svc-1@1',
                kind: 'incident',
                sourceType: 'incident',
                sourceId: 'service:svc-1',
                href: '/inbox/incidents/service%3Asvc-1%401',
            }),
            null,
            NOW
        )

        expect(item.to).toBe('/inbox/incidents/service%3Asvc-1%401')
        expect(item.source).toBe('incidents')
        expect(item.approvalId).toBeNull()
    })
})

describe('selectAttentionRows', () => {
    it('drops an actively snoozed row from open and returns it under snoozed', () => {
        const snoozed = row({
            userId: 'user-1',
            snoozedUntil: '2026-12-13T18:00:00.000Z',
        })
        const input = { shared: [row()], userRows: [snoozed] }

        expect(selectAttentionRows(input, { state: 'open' }, NOW)).toEqual([])
        expect(
            selectAttentionRows(input, { state: 'snoozed' }, NOW).map(
                (item) => item.fingerprint
            )
        ).toEqual(['deployment:svc-1:failed:run-1'])
    })

    it('renders a dismissed row from its copy after the shared condition resolved', () => {
        const dismissed = row({
            userId: 'user-1',
            dismissedAt: '2026-12-13T10:00:00.000Z',
            fingerprint: 'incident:old@1',
            conditionId: 'incident:old',
            kind: 'incident',
            sourceType: 'incident',
            href: '/inbox/incidents/old',
        })

        const items = selectAttentionRows(
            { shared: [], userRows: [dismissed] },
            { state: 'dismissed' },
            NOW
        )

        expect(items).toHaveLength(1)
        expect(items[0]?.to).toBe('/inbox/incidents/old')
        expect(items[0]?.resolvedAt).toBeNull()
    })

    it('exposes who/why only while the server-clock snooze is active', () => {
        const snoozed = row({
            userId: 'user-1',
            snoozedUntil: '2026-12-13T18:00:00.000Z',
            snoozedByUserId: 'user-9',
            snoozeReason: 'waiting on vendor',
        })
        const input = { shared: [row()], userRows: [snoozed] }

        const [item] = selectAttentionRows(input, { state: 'snoozed' }, NOW)
        expect(item?.snoozedByUserId).toBe('user-9')
        expect(item?.snoozeReason).toBe('waiting on vendor')
        expect(item?.ownerUserId).toBeNull()
        expect(item?.ownerName).toBeNull()
        expect(item?.snoozedByName).toBeNull()
    })

    it('treats a past until as inactive: the open view does not hide it', () => {
        const expired = row({
            userId: 'user-1',
            snoozedUntil: '2026-12-13T11:00:00.000Z',
            snoozedByUserId: 'user-9',
            snoozeReason: 'already over',
        })
        const input = { shared: [row()], userRows: [expired] }

        const open = selectAttentionRows(input, { state: 'open' }, NOW)
        expect(open.map((item) => item.fingerprint)).toEqual([
            'deployment:svc-1:failed:run-1',
        ])
        expect(open[0]?.snoozedUntil).toBeNull()
        expect(open[0]?.snoozedByUserId).toBeNull()
        expect(selectAttentionRows(input, { state: 'snoozed' }, NOW)).toEqual(
            []
        )
    })

    it('filters by owner: mine is the caller, unassigned is null, all is default', () => {
        const mine = row({
            fingerprint: 'deployment:mine',
            conditionId: 'deployment:mine',
            ownerUserId: 'user-1',
        })
        const theirs = row({
            fingerprint: 'deployment:theirs',
            conditionId: 'deployment:theirs',
            ownerUserId: 'user-2',
        })
        const free = row({
            fingerprint: 'deployment:free',
            conditionId: 'deployment:free',
        })
        const input = { shared: [mine, theirs, free], userRows: [] }

        expect(
            selectAttentionRows(
                input,
                { state: 'open', owner: 'mine', callerUserId: 'user-1' },
                NOW
            ).map((item) => item.fingerprint)
        ).toEqual(['deployment:mine'])
        expect(
            selectAttentionRows(
                input,
                { state: 'open', owner: 'unassigned', callerUserId: 'user-1' },
                NOW
            ).map((item) => item.fingerprint)
        ).toEqual(['deployment:free'])
        expect(
            selectAttentionRows(
                input,
                { state: 'open', owner: 'all', callerUserId: 'user-1' },
                NOW
            )
        ).toHaveLength(3)
    })

    it('reads a personal row owner from that row itself, never the override copy', () => {
        const personal = row({
            userId: 'user-1',
            fingerprint: 'watch:own',
            conditionId: 'watch:own',
            kind: 'watch',
            sourceType: 'watch',
            ownerUserId: 'user-1',
        })

        const items = selectAttentionRows(
            { shared: [], userRows: [personal] },
            { state: 'open', owner: 'mine', callerUserId: 'user-1' },
            NOW
        )
        expect(items.map((item) => item.ownerUserId)).toEqual(['user-1'])
    })

    it('filters by severity and source without a second pass anywhere else', () => {
        const action = row({
            conditionId: 'delivery_failure:ch-1',
            fingerprint: 'delivery_failure:ch-1:x:2026-12-13T10:00:00.000Z',
            kind: 'delivery_failure',
            sourceType: 'delivery_failure',
            severity: 'action',
            serviceId: null,
            href: '/settings/integrations/deliveries',
        })

        const items = selectAttentionRows(
            { shared: [row(), action], userRows: [] },
            { state: 'open', severity: 'action', source: 'deliveries' },
            NOW
        )

        expect(items.map((item) => item.kind)).toEqual(['delivery_failure'])
    })
})
