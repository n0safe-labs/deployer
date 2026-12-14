import { describe, expect, it } from 'vitest'

import type { AttentionItem } from '@deployer/bff-contracts'

import {
    groupDeliveryFailures,
    mergeAttentionItems,
} from './merge-attention-items'

import type { FailedDeliveryRow } from '../attention-item.model'

const NOW = new Date('2026-12-13T12:00:00.000Z')

const approval: AttentionItem = {
    id: 'approval:a1',
    fingerprint: 'approval:a1:0/1',
    kind: 'approval',
    severity: 'blocking',
    title: 'Approve deployment:create',
    detail: 'Ada · 0/1 · expires 2026-12-14',
    href: '/inbox?approval=a1',
    owner: { capability: 'approval:approve' },
    createdAt: '2026-12-13T09:00:00.000Z',
    seenAt: null,
    snoozedUntil: null,
}

const delivery = (
    overrides: Partial<FailedDeliveryRow> = {}
): FailedDeliveryRow => ({
    id: 'd1',
    channelId: 'channel-1',
    channelName: 'Ops Slack',
    resourceKey: 'service:svc-1',
    error: '404 not found',
    statusCode: 404,
    createdAt: '2026-12-13T10:00:00.000Z',
    ...overrides,
})

describe('mergeAttentionItems', () => {
    it('folds the four persisted families with the derived six and a failed delivery', () => {
        const merged = mergeAttentionItems(
            {
                derived: [approval],
                incidents: [
                    {
                        id: 'service:svc-1@1765000000000',
                        title: 'Service down — svc-1',
                        detail: '1 notification channel · 1 notification',
                        severity: 'blocking',
                        href: '/inbox/incidents/service%3Asvc-1%401765000000000',
                        sourceId: 'service:svc-1',
                        serviceId: 'svc-1',
                        firstSeenAt: '2026-12-13T08:00:00.000Z',
                    },
                ],
                accessReviews: [
                    {
                        campaignId: 'campaign-1',
                        name: 'Q4 owners',
                        dueAt: '2026-12-13T09:00:00.000Z',
                        pending: 4,
                        total: 10,
                    },
                ],
                deliveries: [
                    delivery(),
                    delivery({
                        id: 'd2',
                        createdAt: '2026-12-13T10:05:00.000Z',
                    }),
                ],
            },
            NOW
        )

        expect(merged.map((row) => row.kind).sort()).toEqual([
            'access_review',
            'approval',
            'delivery_failure',
            'incident',
        ])

        const deliveryRow = merged.find(
            (row) => row.kind === 'delivery_failure'
        )
        expect(deliveryRow).toMatchObject({
            sourceId: 'channel-1',
            serviceId: 'svc-1',
            severity: 'action',
            title: 'Ops Slack — notification delivery failing',
            href: '/settings/integrations/deliveries',
            lastSeenAt: NOW.toISOString(),
        })
        expect(deliveryRow?.detail).toContain('2 failed deliveries')
        expect(deliveryRow?.fingerprint).toBe(
            'delivery_failure:channel-1:service:svc-1:2026-12-13T10:05:00.000Z'
        )

        const review = merged.find((row) => row.kind === 'access_review')
        expect(review).toMatchObject({
            severity: 'blocking',
            sourceId: 'campaign-1',
            href: '/access/review?review=campaign-1',
        })
        expect(review?.detail).toContain('4 of 10 grants')

        const incident = merged.find((row) => row.kind === 'incident')
        expect(incident?.fingerprint).toBe(
            'incident:service:svc-1@1765000000000'
        )
        expect(incident?.firstSeenAt).toBe('2026-12-13T08:00:00.000Z')
    })

    it('keeps one row per fingerprint and orders blocking before action', () => {
        const actionReview = {
            campaignId: 'campaign-2',
            name: 'Q1 owners',
            dueAt: '2027-01-01T00:00:00.000Z',
            pending: 2,
            total: 3,
        }
        const merged = mergeAttentionItems(
            {
                derived: [approval],
                incidents: [],
                accessReviews: [actionReview],
                deliveries: [delivery()],
            },
            NOW
        )

        expect(merged[0]?.severity).toBe('blocking')
        expect(merged.at(-1)?.kind).toBe('access_review')
        expect(new Set(merged.map((row) => row.fingerprint)).size).toBe(
            merged.length
        )
    })
})

describe('groupDeliveryFailures', () => {
    it('keeps one signal per channel and resource, with the latest error', () => {
        const grouped = groupDeliveryFailures([
            delivery(),
            delivery({
                id: 'd2',
                createdAt: '2026-12-13T10:05:00.000Z',
                error: '410 gone',
            }),
            delivery({
                id: 'd3',
                resourceKey: 'service:svc-2',
                createdAt: '2026-12-13T10:01:00.000Z',
            }),
        ])

        expect(grouped).toHaveLength(2)
        const svc1 = grouped.find(
            (signal) => signal.resourceKey === 'service:svc-1'
        )
        expect(svc1).toMatchObject({
            failures: 2,
            lastFailedAt: '2026-12-13T10:05:00.000Z',
            lastError: '410 gone',
            serviceId: 'svc-1',
        })
    })
})
