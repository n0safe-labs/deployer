import { describe, expect, it } from 'vitest'

import { projectsDirectoryQuerySchema } from '@deployer/bff-contracts'

import { toProjectListQuery } from './project-directory.translation'

const parse = (input: unknown) => projectsDirectoryQuerySchema.parse(input)

describe('projects directory screen contract', () => {
    it('applies the page and sort defaults', () => {
        expect(parse({})).toEqual({
            sortBy: 'updatedAt',
            sortDirection: 'desc',
            limit: 20,
            offset: 0,
        })
    })

    it('trims the search term', () => {
        expect(parse({ search: '  api  ' })).toMatchObject({ search: 'api' })
    })

    it('rejects the service filter language', () => {
        const result = projectsDirectoryQuerySchema.safeParse({
            filter: { name: { operator: 'like', value: 'api' } },
        })

        expect(result.success).toBe(false)
    })

    it('rejects an unknown sort field', () => {
        expect(
            projectsDirectoryQuerySchema.safeParse({ sortBy: 'lastDeploy' })
                .success
        ).toBe(false)
    })
})

describe('toProjectListQuery', () => {
    it('maps search to the service predicate and keeps paging/sort', () => {
        expect(
            toProjectListQuery(
                parse({
                    search: ' api ',
                    sortBy: 'name',
                    sortDirection: 'asc',
                    limit: 5,
                    offset: 10,
                })
            )
        ).toEqual({
            limit: 5,
            offset: 10,
            sortBy: 'name',
            sortDirection: 'asc',
            filter: {
                name: { operator: 'ilike', value: 'api' },
            },
        })
    })

    it('omits the filter when the screen has no search term', () => {
        expect(toProjectListQuery(parse({}))).toEqual({
            limit: 20,
            offset: 0,
            sortBy: 'updatedAt',
            sortDirection: 'desc',
        })
    })

    it('treats an empty search box as no filter', () => {
        expect(toProjectListQuery(parse({ search: '   ' }))).not.toHaveProperty(
            'filter'
        )
    })
})
