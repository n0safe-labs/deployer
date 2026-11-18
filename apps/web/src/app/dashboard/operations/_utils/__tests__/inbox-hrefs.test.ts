import { describe, expect, it } from 'vitest'

import type { AttentionItem } from '@deployer/bff-contracts'

import { inboxAction } from '../inbox-hrefs'

function item(
    id: string,
    kind: AttentionItem['kind'],
    href: string
): AttentionItem {
    return {
        id,
        fingerprint: `${id}:evidence`,
        kind,
        severity: 'action',
        title: id,
        detail: '',
        href,
        owner: { capability: 'node:operate' },
        createdAt: '2026-10-25T10:00:00.000Z',
        seenAt: null,
        snoozedUntil: null,
    }
}

describe('inboxAction', () => {
    it('addresses an approval decision by its own id, not by the list filter', () => {
        expect(
            inboxAction(
                item(
                    'approval:3f2a',
                    'approval',
                    '/dashboard/operations?type=approval'
                )
            )
        ).toEqual({
            kind: 'sheet',
            sheet: 'approval',
            id: '3f2a',
            verb: 'Review',
        })
    })

    it('addresses an admission decision by its own id', () => {
        expect(
            inboxAction(item('admission:9c1b', 'admission', '/dashboard/nodes'))
        ).toEqual({
            kind: 'sheet',
            sheet: 'admission',
            id: '9c1b',
            verb: 'Decide',
        })
    })

    it('sends a failed deployment to the runs of its own service', () => {
        expect(
            inboxAction(
                item('deployment:svc-1', 'deployment', '/dashboard/deployments')
            )
        ).toEqual({
            kind: 'link',
            href: '/dashboard/deployments?service=svc-1',
            verb: 'Open runs',
        })
    })

    it('keeps a href that already names the object', () => {
        expect(
            inboxAction(item('node:n-1', 'node', '/dashboard/nodes/n-1'))
        ).toEqual({
            kind: 'link',
            href: '/dashboard/nodes/n-1',
            verb: 'Open node',
        })
        expect(inboxAction(item('edge:p-1', 'edge', '/dashboard/network'))).toEqual(
            { kind: 'link', href: '/dashboard/network', verb: 'Network' }
        )
    })
})
