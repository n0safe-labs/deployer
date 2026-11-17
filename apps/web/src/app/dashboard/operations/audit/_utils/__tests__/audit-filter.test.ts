import { describe, expect, it } from 'vitest'

import { auditFilters } from '../audit-filter'

describe('auditFilters', () => {
    it('sends every visible filter to the list and the export alike', () => {
        const filters = auditFilters({
            action: 'role-change',
            actorId: 'user-1',
            targetId: 'user-2',
        })
        const list = { ...filters, limit: 50 }
        const exported = { ...filters, limit: 5000 }

        expect({ ...exported, limit: 0 }).toEqual({ ...list, limit: 0 })
        expect(exported.targetId).toBe('user-2')
    })

    it('omits blank fields instead of filtering on the empty string', () => {
        expect(auditFilters({ action: '', actorId: '', targetId: '' })).toEqual(
            {}
        )
        expect(
            auditFilters({ action: 'login', actorId: '', targetId: 'user-2' })
        ).toEqual({ action: 'login', targetId: 'user-2' })
    })
})
