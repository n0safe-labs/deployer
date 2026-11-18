import { describe, expect, it } from 'vitest'

import { auditFilters } from '../audit-filter'

describe('auditFilters', () => {
    it('sends every visible filter to the list and the export alike', () => {
        const filters = auditFilters({
            q: 'role',
            action: 'role-change',
            actorId: 'user-1',
            targetId: 'user-2',
            from: '2026-11-01',
            to: '2026-11-18',
        })

        expect(filters).toEqual({
            q: 'role',
            action: 'role-change',
            actorId: 'user-1',
            targetId: 'user-2',
            from: '2026-11-01T00:00:00.000Z',
            to: '2026-11-18T23:59:59.999Z',
        })
    })

    it('omits blank fields instead of filtering on the empty string', () => {
        expect(auditFilters({})).toEqual({})
        expect(auditFilters({ q: '  ', action: '', actorId: '' })).toEqual({})
        expect(auditFilters({ action: 'login', targetId: 'user-2' })).toEqual({
            action: 'login',
            targetId: 'user-2',
        })
    })

    it('keeps a timestamp that already carries a time', () => {
        expect(
            auditFilters({ from: '2026-11-01T09:30:00.000Z' }).from
        ).toBe('2026-11-01T09:30:00.000Z')
    })
})
