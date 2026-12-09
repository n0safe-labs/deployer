import { describe, expect, it } from 'vitest'

import type { AttentionItem } from '@deployer/bff-contracts'

import { toNeedsYou } from './board-items'

const item = (overrides: Partial<AttentionItem>): AttentionItem => ({
    id: 'node:n1',
    fingerprint: 'node:n1:silent',
    kind: 'node',
    severity: 'action',
    title: 'n1 not answering',
    detail: 'No report for 9 min',
    href: '/dashboard/nodes/n1',
    owner: { capability: 'node:operate' },
    createdAt: '2026-11-17T10:00:00.000Z',
    seenAt: null,
    snoozedUntil: null,
    ...overrides,
})

describe('toNeedsYou', () => {
    it('opens an approval row’s decision sheet instead of the board root', () => {
        const row = toNeedsYou(
            item({
                id: 'approval:appr-1',
                kind: 'approval',
                severity: 'blocking',
                href: '/dashboard/operations?type=approval',
            })
        )

        expect(row.to).toBe('/inbox?approval=appr-1')
        expect(row.approvalId).toBe('appr-1')
        expect(row.to).not.toBe('/')
    })

    it('translates a non-approval legacy link to the dashboard route that owns it', () => {
        const row = toNeedsYou(item({ href: '/dashboard/nodes/n1' }))

        expect(row.approvalId).toBeNull()
        expect(row.to).toBe('/fleet')
    })

    it('URL-encodes an approval id in the link it builds', () => {
        const row = toNeedsYou(
            item({
                id: 'approval:appr/1 2',
                kind: 'approval',
                href: '/dashboard/operations?type=approval',
            })
        )

        expect(row.approvalId).toBe('appr/1 2')
        expect(row.to).toBe('/inbox?approval=appr%2F1%202')
    })

    it('falls back to the inbox for a malformed approval id, never the board root', () => {
        const row = toNeedsYou(
            item({
                id: 'approval:',
                kind: 'approval',
                href: '/dashboard/operations?type=approval',
            })
        )

        expect(row.approvalId).toBeNull()
        expect(row.to).toBe('/inbox')
        expect(row.to).not.toBe('/')
    })

    it('carries the row’s words without the attention-only fields', () => {
        const attention = item({})
        const row = toNeedsYou(attention)

        expect(row).toEqual({
            id: attention.id,
            title: attention.title,
            detail: attention.detail,
            severity: attention.severity,
            kind: attention.kind,
            approvalId: null,
            to: '/fleet',
            createdAt: attention.createdAt,
            seenAt: attention.seenAt,
        })
    })
})
