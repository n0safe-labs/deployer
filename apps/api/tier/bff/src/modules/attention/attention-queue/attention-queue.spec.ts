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
