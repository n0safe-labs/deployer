import { describe, expect, it } from 'vitest'

import type { AttentionItem } from '@deployer/bff-contracts'

import {
    failedSections,
    filterInboxItems,
    sortInboxItems,
} from '../inbox-items'

function item(
    id: string,
    severity: AttentionItem['severity'],
    createdAt: string,
    kind: AttentionItem['kind'] = 'deployment'
): AttentionItem {
    return {
        id,
        fingerprint: `${id}:evidence`,
        kind,
        severity,
        title: id,
        detail: '',
        href: '/dashboard/operations',
        owner: { capability: 'approval:approve' },
        createdAt,
        seenAt: null,
        snoozedUntil: null,
    }
}

describe('sortInboxItems', () => {
    it('puts blocking rows first, then the oldest, without mutating the input', () => {
        const input = [
            item('action-new', 'action', '2026-01-01T12:00:00.000Z'),
            item('blocking-new', 'blocking', '2026-01-01T11:00:00.000Z'),
            item('blocking-old', 'blocking', '2026-01-01T10:00:00.000Z'),
        ]
        expect(sortInboxItems(input).map((row) => row.id)).toEqual([
            'blocking-old',
            'blocking-new',
            'action-new',
        ])
        expect(input[0]?.id).toBe('action-new')
    })
})

describe('filterInboxItems', () => {
    it('filters by kind and treats all as no filter', () => {
        const rows = [
            item(
                'approval-1',
                'blocking',
                '2026-01-01T10:00:00.000Z',
                'approval'
            ),
            item('edge-1', 'action', '2026-01-01T11:00:00.000Z', 'edge'),
        ]
        expect(filterInboxItems(rows, 'all')).toBe(rows)
        expect(filterInboxItems(rows, 'edge').map((row) => row.id)).toEqual([
            'edge-1',
        ])
    })
})

describe('failedSections', () => {
    it('names only the sources that did not answer', () => {
        expect(
            failedSections([
                { name: 'approvals', ok: true },
                { name: 'ingress', ok: false },
            ])
        ).toEqual(['ingress'])
    })
})
