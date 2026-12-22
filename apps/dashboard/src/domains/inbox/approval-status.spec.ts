import { describe, expect, it } from 'vitest'

import {
    approvalActionLabel,
    approvalBindingSummary,
    approvalIsExpired,
    approvalLink,
    approvalStatusDetail,
    approvalStatusView,
} from './approval-status'

const NOW = new Date('2026-12-16T12:00:00.000Z')

describe('approvalLink', () => {
    it('encodes the approval id into the inbox decision-sheet route', () => {
        expect(approvalLink('a b/c')).toBe('/inbox?approval=a%20b%2Fc')
    })
})

describe('approvalIsExpired', () => {
    it('derives expiry from the clock for pending/approved rows', () => {
        expect(
            approvalIsExpired(
                { status: 'pending', expiresAt: '2026-12-16T11:59:59.000Z' },
                NOW
            )
        ).toBe(true)
        expect(
            approvalIsExpired(
                { status: 'pending', expiresAt: '2026-12-16T12:00:01.000Z' },
                NOW
            )
        ).toBe(false)
    })

    it('trusts the server flag/status and never calls consumed rows expired', () => {
        expect(
            approvalIsExpired(
                {
                    status: 'approved',
                    expired: true,
                    expiresAt: '2027-01-01T00:00:00.000Z',
                },
                NOW
            )
        ).toBe(true)
        expect(
            approvalIsExpired(
                {
                    status: 'consumed',
                    expiresAt: '2026-12-16T10:00:00.000Z',
                    consumedAt: '2026-12-16T09:00:00.000Z',
                },
                NOW
            )
        ).toBe(false)
    })
})

describe('approvalStatusView', () => {
    it('offers decisions only for another person on an unexpired pending request', () => {
        const pending = approvalStatusView(
            {
                status: 'pending',
                expiresAt: '2026-12-16T13:00:00.000Z',
                approvals: 0,
                requiredApprovals: 2,
            },
            NOW
        )
        expect(pending).toMatchObject({
            status: 'pending',
            word: 'Pending',
            actionable: true,
            progress: '0 of 2 approvals',
        })
        expect(
            approvalStatusView(
                {
                    status: 'pending',
                    isOwn: true,
                    expiresAt: '2026-12-16T13:00:00.000Z',
                },
                NOW
            ).actionable
        ).toBe(false)
    })

    it('renders expired, consumed and action-bound status words', () => {
        expect(
            approvalStatusView(
                { status: 'pending', expiresAt: '2026-12-16T11:00:00.000Z' },
                NOW
            )
        ).toMatchObject({
            status: 'expired',
            word: 'Expired',
            actionable: false,
        })
        expect(
            approvalStatusView(
                {
                    status: 'consumed',
                    consumedAt: '2026-12-16T10:00:00.000Z',
                },
                NOW
            )
        ).toMatchObject({
            status: 'consumed',
            word: 'Consumed',
            consumed: true,
        })
        expect(approvalStatusView({ status: 'denied' }, NOW)).toMatchObject({
            status: 'denied',
            word: 'Denied',
            actionable: false,
        })
    })
})

describe('action labels and binding summary', () => {
    it('labels known action types and falls back to the permission', () => {
        expect(
            approvalActionLabel({
                actionType: 'organization.role_binding.grant',
                permission: 'role:assign',
            })
        ).toBe('Grant organization role binding')
        expect(
            approvalActionLabel({
                actionType: 'service-account.token.mint',
                permission: 'token:create',
            })
        ).toBe('Mint service account token')
        expect(
            approvalActionLabel({
                actionType: 'unknown.action',
                permission: 'user:delete',
            })
        ).toBe('user:delete')
    })

    it('summarizes the bound target and legacy rows', () => {
        expect(
            approvalBindingSummary({
                actionId: 'binding-1',
                resourceHash: 'abcdef0123456789',
            })
        ).toBe('action binding-1 · resource abcdef012345…')
        expect(
            approvalBindingSummary({ actionId: null, resourceHash: null })
        ).toBe('Legacy request')
    })
})

describe('approvalStatusDetail', () => {
    it('describes consumed/expired/pending states', () => {
        expect(
            approvalStatusDetail(
                {
                    status: 'pending',
                    expiresAt: '2026-12-16T13:00:00.000Z',
                    approvals: 1,
                    requiredApprovals: 1,
                },
                NOW
            )
        ).toBe('1 of 1 approvals · expires 2026-12-16T13:00:00.000Z')
        expect(
            approvalStatusDetail(
                {
                    status: 'consumed',
                    consumedAt: '2026-12-16T09:00:00.000Z',
                },
                NOW
            )
        ).toBe('Consumed 2026-12-16T09:00:00.000Z')
        expect(
            approvalStatusDetail(
                { status: 'pending', expiresAt: '2026-12-16T11:00:00.000Z' },
                NOW
            )
        ).toBe('Expired 2026-12-16T11:00:00.000Z')
    })
})
