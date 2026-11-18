import { describe, expect, it } from 'vitest'

import { servicesDirectoryQuerySchema } from '@deployer/bff-contracts'

import { toServiceListQuery } from './services-directory.translation'

const parse = (input: unknown) => servicesDirectoryQuerySchema.parse(input)

describe('services directory screen contract', () => {
    it('applies page and sort defaults', () => {
        expect(parse({})).toEqual({
            activity: 'all',
            sortBy: 'name',
            sortDirection: 'asc',
            limit: 20,
            offset: 0,
        })
    })

    it('rejects the service filter language', () => {
        expect(
            servicesDirectoryQuerySchema.safeParse({
                filter: { name: { operator: 'like', value: 'api' } },
            }).success
        ).toBe(false)
    })
})

describe('toServiceListQuery', () => {
    it('maps search, project and activity to service predicates', () => {
        expect(
            toServiceListQuery(
                parse({
                    search: ' api ',
                    projectId: '00000000-0000-4000-8000-000000000001',
                    activity: 'inactive',
                    sortBy: 'updatedAt',
                    sortDirection: 'desc',
                    limit: 50,
                    offset: 10,
                })
            )
        ).toEqual({
            limit: 50,
            offset: 10,
            sortBy: 'updatedAt',
            sortDirection: 'desc',
            filter: {
                _and: [
                    {
                        name: { operator: 'ilike', value: 'api' },
                    },
                    {
                        projectId: {
                            operator: 'eq',
                            value: '00000000-0000-4000-8000-000000000001',
                        },
                    },
                    {
                        isActive: { operator: 'eq', value: false },
                    },
                ],
            },
        })
    })

    it('omits the filter when nothing narrows the list', () => {
        expect(toServiceListQuery(parse({ activity: 'all' }))).toEqual({
            limit: 20,
            offset: 0,
            sortBy: 'name',
            sortDirection: 'asc',
        })
    })
})
