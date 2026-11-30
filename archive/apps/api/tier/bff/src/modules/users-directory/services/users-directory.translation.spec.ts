import { describe, expect, it } from 'vitest'

import { usersDirectoryQuerySchema } from '@deployer/bff-contracts'

import { toUserListQuery } from './users-directory.translation'

const parse = (input: unknown) => usersDirectoryQuerySchema.parse(input)

describe('users directory screen contract', () => {
    it('applies page and sort defaults', () => {
        expect(parse({})).toEqual({
            status: 'all',
            sortBy: 'createdAt',
            sortDirection: 'desc',
            limit: 20,
            offset: 0,
        })
    })

    it('rejects the identity filter language', () => {
        expect(
            usersDirectoryQuerySchema.safeParse({
                filter: { email: { operator: 'like', value: 'a' } },
            }).success
        ).toBe(false)
    })
})

describe('toUserListQuery', () => {
    it('maps search to a name/email OR and keeps role/status', () => {
        expect(
            toUserListQuery(
                parse({
                    search: ' ada ',
                    role: 'superAdmin',
                    status: 'banned',
                    sortBy: 'name',
                    sortDirection: 'asc',
                    limit: 10,
                    offset: 20,
                })
            )
        ).toEqual({
            limit: 10,
            offset: 20,
            sortBy: 'name',
            sortDirection: 'asc',
            filter: {
                _and: [
                    {
                        _or: [
                            { name: { operator: 'ilike', value: 'ada' } },
                            { email: { operator: 'ilike', value: 'ada' } },
                        ],
                    },
                    { role: { operator: 'eq', value: 'superAdmin' } },
                    { banned: { operator: 'eq', value: true } },
                ],
            },
        })
    })

    it('expands active to not-banned including null', () => {
        expect(toUserListQuery(parse({ status: 'active' }))).toMatchObject({
            filter: {
                _or: [
                    { banned: { operator: 'eq', value: false } },
                    { banned: { operator: 'isNull', value: true } },
                ],
            },
        })
    })

    it('omits the filter when nothing narrows the list', () => {
        expect(toUserListQuery(parse({ status: 'all' }))).toEqual({
            limit: 20,
            offset: 0,
            sortBy: 'createdAt',
            sortDirection: 'desc',
        })
    })
})
