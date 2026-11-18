import { describe, expect, it } from 'vitest'

import type { AttentionItem } from '@deployer/bff-contracts'

import {
    countInboxItems,
    failedSections,
    filterInboxItems,
    onlyMine,
    sortInboxItems,
    unseenInboxItems,
} from '../inbox-items'

function item(
    id: string,
    severity: AttentionItem['severity'],
    createdAt: string,
    kind: AttentionItem['kind'] = 'deployment',
    capability = 'deployment:create'
): AttentionItem {
    return {
        id,
        fingerprint: `${id}:evidence`,
        kind,
        severity,
        title: id,
        detail: '',
        href: '/dashboard/operations',
        owner: { capability },
        createdAt,
        seenAt: null,
        snoozedUntil: null,
    }
}

const holdsEverything = () => true
const holdsNothing = () => false

describe('sortInboxItems', () => {
    const input = [
        item('action-new', 'action', '2026-01-01T12:00:00.000Z'),
        item('blocking-new', 'blocking', '2026-01-01T11:00:00.000Z'),
        item('blocking-old', 'blocking', '2026-01-01T10:00:00.000Z'),
    ]

    it('puts blocking rows first, then the oldest, without mutating the input', () => {
        expect(sortInboxItems(input).map((row) => row.id)).toEqual([
            'blocking-old',
            'blocking-new',
            'action-new',
        ])
        expect(input[0]?.id).toBe('action-new')
    })

    it('orders by age only when the URL asks for it', () => {
        expect(sortInboxItems(input, 'age').map((row) => row.id)).toEqual([
            'blocking-old',
            'blocking-new',
            'action-new',
        ])
        expect(
            sortInboxItems(
                [
                    item('old-action', 'action', '2026-01-01T09:00:00.000Z'),
                    item('new-blocking', 'blocking', '2026-01-01T13:00:00.000Z'),
                ],
                'age'
            ).map((row) => row.id)
        ).toEqual(['old-action', 'new-blocking'])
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

describe('onlyMine', () => {
    it('keeps the rows whose capability the account holds', () => {
        const rows = [
            item('a', 'action', '2026-01-01T10:00:00.000Z', 'node', 'node:operate'),
            item(
                'b',
                'action',
                '2026-01-01T10:00:00.000Z',
                'edge',
                'edge:manage'
            ),
        ]
        expect(
            onlyMine(rows, (capability) => capability === 'node:operate').map(
                (row) => row.id
            )
        ).toEqual(['a'])
        expect(onlyMine(rows, holdsNothing)).toEqual([])
        expect(onlyMine(rows, holdsEverything)).toHaveLength(2)
    })
})

describe('countInboxItems', () => {
    it('counts every kind of the pool it is given, never of a different one', () => {
        const counts = countInboxItems([
            item('a', 'blocking', '2026-01-01T10:00:00.000Z', 'approval'),
            item('b', 'action', '2026-01-01T10:00:00.000Z', 'mesh'),
            item('c', 'action', '2026-01-01T10:00:00.000Z', 'mesh'),
        ])
        expect(counts.all).toBe(3)
        expect(counts.kinds).toMatchObject({
            approval: 1,
            admission: 0,
            deployment: 0,
            node: 0,
            edge: 0,
            mesh: 2,
        })
    })
})

describe('unseenInboxItems', () => {
    it('counts only rows older than the watermark', () => {
        const seen = {
            ...item('seen', 'action', '2026-01-01T10:00:00.000Z'),
            seenAt: '2026-01-01T11:00:00.000Z',
        }
        expect(
            unseenInboxItems([seen, item('new', 'action', '2026-01-01T12:00:00.000Z')])
        ).toHaveLength(1)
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
