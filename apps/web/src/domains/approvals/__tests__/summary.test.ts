import { describe, expect, it } from 'vitest'

import { approvalAction, approvalFacts, expiresIn } from '../summary'

describe('approvalAction', () => {
    it('turns a known capability into what it lets the requester do', () => {
        expect(approvalAction('deployment:trigger')).toBe(
            'deploy or change a deployment of'
        )
        expect(approvalAction('project:delete')).toBe('change')
    })

    it('keeps an unmapped capability readable instead of guessing', () => {
        expect(approvalAction('billing:refund')).toBe('use billing:refund on')
    })
})

describe('approvalFacts', () => {
    it('orders known scope keys and keeps unknown ones', () => {
        expect(
            approvalFacts({ extra: 2, serviceId: 's-1', projectId: 'p-1' })
        ).toEqual([
            { label: 'service', value: 's-1' },
            { label: 'project', value: 'p-1' },
            { label: 'extra', value: '2' },
        ])
    })

    it('drops null and undefined values', () => {
        expect(approvalFacts({ serviceId: null, projectId: 'p-1' })).toEqual([
            { label: 'project', value: 'p-1' },
        ])
    })
})

describe('expiresIn', () => {
    const now = Date.UTC(2026, 10, 17, 12, 0, 0)

    it('says minutes, hours and days in the unit an operator thinks in', () => {
        expect(expiresIn(new Date(now + 5 * 60_000), now)).toBe(
            'expires in 5 min'
        )
        expect(expiresIn(new Date(now + 23 * 3_600_000), now)).toBe(
            'expires in 23 h'
        )
        expect(expiresIn(new Date(now + 72 * 3_600_000), now)).toBe(
            'expires in 3 d'
        )
    })

    it('says expired rather than a negative number', () => {
        expect(expiresIn(new Date(now - 60_000), now)).toBe('expired')
        expect(expiresIn('not-a-date', now)).toBe('expiry unknown')
    })
})
