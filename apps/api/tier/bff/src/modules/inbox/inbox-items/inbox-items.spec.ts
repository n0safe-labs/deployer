import { describe, expect, it } from 'vitest'

import type { AttentionItem } from '@deployer/bff-contracts'

import { approvalIdOf, failedSources, toInboxItem } from './inbox-items'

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

describe('toInboxItem', () => {
    it('sends an approval row to its decision sheet and keeps it unquietable', () => {
        const row = toInboxItem(
            item({
                id: 'approval:3f1c',
                kind: 'approval',
                severity: 'blocking',
                href: '/dashboard/operations?type=approval',
            })
        )
        expect(row.approvalId).toBe('3f1c')
        expect(row.to).toBe('/inbox?approval=3f1c')
        expect(row.quietable).toBe(false)
    })

    it('sends a node row to the node it names, not the fleet root', () => {
        const row = toInboxItem(item({}))
        expect(row.approvalId).toBeNull()
        expect(row.to).toBe('/fleet/nodes/n1')
        expect(row.quietable).toBe(true)
    })

    it('sends an admission row to the admissions queue', () => {
        const row = toInboxItem(
            item({
                id: 'admission:a1',
                kind: 'admission',
                href: '/dashboard/nodes',
            })
        )
        expect(row.to).toBe('/fleet/admissions')
    })

    it('translates a legacy ingress link to the network screen', () => {
        const row = toInboxItem(
            item({
                id: 'edge:edge-1',
                kind: 'edge',
                href: '/dashboard/network',
            })
        )
        expect(row.to).toBe('/network')
    })
})

describe('approvalIdOf', () => {
    it('is null for a non-approval row and for an empty id', () => {
        expect(approvalIdOf(item({}))).toBeNull()
        expect(
            approvalIdOf(item({ id: 'approval:', kind: 'approval' }))
        ).toBeNull()
    })
})

describe('failedSources', () => {
    it('names only the known sources that failed', () => {
        expect(
            failedSources(
                [
                    { name: 'approvals', ok: false },
                    { name: 'nodes', ok: true },
                    { name: 'mystery', ok: false },
                ],
                ['approvals', 'nodes'] as const
            )
        ).toEqual(['approvals'])
    })

    it('is empty when every source answered', () => {
        expect(
            failedSources([{ name: 'nodes', ok: true }], ['nodes'] as const)
        ).toEqual([])
    })
})
