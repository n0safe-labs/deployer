import { describe, expect, it } from 'vitest'

import { usersQuerySchema } from '../_models/users-query'

import { usersListFilter } from './users-filter'

/** Defaults applied, so a test asserts the filter and not the URL parsing. */
const query = (patch: Record<string, unknown> = {}) =>
    usersQuerySchema.parse(patch)

describe('usersListFilter', () => {
    it('sends no filter for the default query', () => {
        expect(usersListFilter(query())).toEqual({})
    })

    it('searches name or email through the contract _or', () => {
        expect(usersListFilter(query({ q: ' ada ' }))).toEqual({
            _or: [
                { name: { operator: 'ilike', value: '%ada%' } },
                { email: { operator: 'ilike', value: '%ada%' } },
            ],
        })
    })

    it('filters the stored role slug exactly, including a custom role', () => {
        expect(usersListFilter(query({ role: 'auditor' }))).toEqual({
            role: { operator: 'eq', value: 'auditor' },
        })
    })

    it('maps status to suspension, not to a page-local predicate', () => {
        expect(usersListFilter(query({ status: 'banned' }))).toEqual({
            banned: { operator: 'eq', value: true },
        })
        expect(usersListFilter(query({ status: 'active' }))).toEqual({
            banned: { operator: 'eq', value: false },
        })
    })

    it('combines search, role and status in one request', () => {
        expect(
            usersListFilter(
                query({ q: 'grace', role: 'viewer', status: 'banned' })
            )
        ).toMatchObject({
            role: { operator: 'eq', value: 'viewer' },
            banned: { operator: 'eq', value: true },
        })
    })
})
