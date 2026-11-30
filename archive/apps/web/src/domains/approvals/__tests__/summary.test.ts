import { describe, expect, it } from 'vitest'

import { approvalAction, approvalFacts } from '../summary'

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
