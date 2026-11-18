import {
    mapScreenFilters,
    type ScreenFilterMapping,
} from '@deployer/orpc-utils'
import type { DeploymentsDirectoryQuery } from '@deployer/bff-contracts'
import type { DeploymentListInput } from '@deployer/runtime-contracts/modules/deployment/list'

const DEPLOYMENTS_DIRECTORY_FILTERS: ScreenFilterMapping<
    DeploymentsDirectoryQuery,
    NonNullable<DeploymentListInput['filter']>
> = {
    status: (value) => {
        if (value === 'all') return undefined
        if (value === 'in-progress') {
            return {
                _or: [
                    { status: { operator: 'eq', value: 'pending' } },
                    { status: { operator: 'eq', value: 'queued' } },
                    { status: { operator: 'eq', value: 'building' } },
                    { status: { operator: 'eq', value: 'deploying' } },
                ],
            }
        }
        return { status: { operator: 'eq', value } }
    },
    environment: (value) => ({ environment: { operator: 'eq', value } }),
    projectId: (value) => ({ projectId: { operator: 'eq', value } }),
    serviceId: (value) => ({ serviceId: { operator: 'eq', value } }),
    nodeId: (value) => ({ nodeId: { operator: 'eq', value } }),
    sourceType: (value) => ({ sourceType: { operator: 'eq', value } }),
}

/** Compile the deployments screen's input into the runtime service's query. */
export function toDeploymentListQuery(
    input: DeploymentsDirectoryQuery
): DeploymentListInput {
    const filter = mapScreenFilters<
        DeploymentsDirectoryQuery,
        NonNullable<DeploymentListInput['filter']>
    >(input, DEPLOYMENTS_DIRECTORY_FILTERS)

    return {
        limit: input.limit,
        offset: input.offset,
        sortBy: input.sortBy,
        sortDirection: input.sortDirection,
        ...(filter === undefined ? {} : { filter }),
    }
}
