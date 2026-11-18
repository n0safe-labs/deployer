import { describe, expect, it } from 'vitest'

import { deploymentsDirectoryQuerySchema } from '@deployer/bff-contracts'

import { toDeploymentListQuery } from './deployments-directory.translation'

const parse = (input: unknown) => deploymentsDirectoryQuerySchema.parse(input)

describe('deployments directory screen contract', () => {
    it('applies page and sort defaults', () => {
        expect(parse({})).toEqual({
            status: 'all',
            sortBy: 'createdAt',
            sortDirection: 'desc',
            limit: 20,
            offset: 0,
        })
    })

    it('rejects the runtime filter language', () => {
        expect(
            deploymentsDirectoryQuerySchema.safeParse({
                filter: { status: { operator: 'in', value: ['failed'] } },
            }).success
        ).toBe(false)
    })
})

describe('toDeploymentListQuery', () => {
    it('maps every screen filter to an equality predicate', () => {
        const projectId = '00000000-0000-4000-8000-000000000001'
        const serviceId = '00000000-0000-4000-8000-000000000002'

        expect(
            toDeploymentListQuery(
                parse({
                    status: 'failed',
                    environment: 'production',
                    projectId,
                    serviceId,
                    sortBy: 'updatedAt',
                    sortDirection: 'asc',
                    limit: 10,
                    offset: 30,
                })
            )
        ).toEqual({
            limit: 10,
            offset: 30,
            sortBy: 'updatedAt',
            sortDirection: 'asc',
            filter: {
                _and: [
                    { status: { operator: 'eq', value: 'failed' } },
                    { environment: { operator: 'eq', value: 'production' } },
                    { projectId: { operator: 'eq', value: projectId } },
                    { serviceId: { operator: 'eq', value: serviceId } },
                ],
            },
        })
    })

    it('expands the in-progress group into an OR of statuses', () => {
        expect(
            toDeploymentListQuery(parse({ status: 'in-progress' }))
        ).toMatchObject({
            filter: {
                _or: [
                    { status: { operator: 'eq', value: 'pending' } },
                    { status: { operator: 'eq', value: 'queued' } },
                    { status: { operator: 'eq', value: 'building' } },
                    { status: { operator: 'eq', value: 'deploying' } },
                ],
            },
        })
    })

    it('omits the filter when nothing narrows the list', () => {
        expect(toDeploymentListQuery(parse({}))).toEqual({
            limit: 20,
            offset: 0,
            sortBy: 'createdAt',
            sortDirection: 'desc',
        })
    })
})
