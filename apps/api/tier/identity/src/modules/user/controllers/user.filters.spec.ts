import { describe, expect, it } from 'vitest'

import { readFilter, readSortField } from './user.filters'

describe('readFilter', () => {
    it('returns an empty filter for anything that is not an object', () => {
        for (const input of [undefined, null, 'x', 3, true]) {
            expect(readFilter(input)).toEqual({})
        }
    })

    it('reads each operator entry as { operator, value }', () => {
        expect(
            readFilter({
                id: { operator: 'eq', value: 'u-1' },
                email: { operator: 'like', value: '@example' },
                name: { operator: 'ilike', value: 'ad' },
                createdAt: { operator: 'gte', value: '2026-01-01' },
            })
        ).toEqual({
            id: { operator: 'eq', value: 'u-1' },
            email: { operator: 'like', value: '@example' },
            name: { operator: 'ilike', value: 'ad' },
            createdAt: { operator: 'gte', value: '2026-01-01' },
        })
    })

    it('drops a malformed entry rather than passing it on', () => {
        expect(
            readFilter({
                id: 'u-1',
                email: { value: 'x' },
                name: { operator: 3 },
                createdAt: null,
            })
        ).toEqual({})
    })

    it('normalises emailVerified to an operator entry', () => {
        const entry = { operator: 'eq', value: false }
        expect(readFilter({ emailVerified: entry })).toEqual({
            emailVerified: entry,
        })
        // `count` accepts an untyped filter, so the raw value is normalised rather than dropped.
        expect(readFilter({ emailVerified: false })).toEqual({
            emailVerified: entry,
        })
        expect(readFilter({ emailVerified: 'false' })).toEqual({})
    })

    it('reads the stored role slug and suspension state', () => {
        expect(
            readFilter({
                role: { operator: 'eq', value: 'auditor' },
                banned: { operator: 'eq', value: true },
            })
        ).toEqual({
            role: { operator: 'eq', value: 'auditor' },
            banned: { operator: 'eq', value: true },
        })
    })

    it('reads _or as alternatives and drops an empty clause', () => {
        expect(
            readFilter({
                _or: [
                    { name: { operator: 'ilike', value: '%ad%' } },
                    { email: { operator: 'ilike', value: '%ad%' } },
                    {},
                ],
            })
        ).toEqual({
            or: [
                { name: { operator: 'ilike', value: '%ad%' } },
                { email: { operator: 'ilike', value: '%ad%' } },
            ],
        })
    })

    it('ignores fields the user filter does not know', () => {
        expect(
            readFilter({ password: { operator: 'eq', value: 'x' } })
        ).toEqual({})
    })
})

describe('readSortField', () => {
    it.each(['createdAt', 'name', 'email', 'updatedAt'])(
        'accepts %s',
        (field) => {
            expect(readSortField(field)).toBe(field)
        }
    )

    it('falls back to createdAt for an unknown or missing field', () => {
        expect(readSortField('password')).toBe('createdAt')
        expect(readSortField(undefined)).toBe('createdAt')
    })
})
