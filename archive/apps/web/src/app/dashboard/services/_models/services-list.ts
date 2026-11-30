import { z } from 'zod'

import type { DeploymentStatus } from '@deployer/contracts-common'
import type { Service } from '@deployer/contracts-entities'

import type { deploymentEndpoints } from '@/domains/deployment/endpoints'
import type { projectEndpoints } from '@/domains/project/endpoints'
import type { serviceEndpoints } from '@/domains/service/endpoints'
import { listQuerySchema } from '@/lib/query/grammar'

/** One row of the list — the service DTO, nothing derived. */
export type ServiceRow = Service

/** The newest run of one service from the page's bounded deployments read. */
export interface LatestDeployment {
    status: DeploymentStatus
    createdAt: string
    domainUrl: string | null
}

/**
 * `/services` — the one paged owner of the service list (`wave-4/08 §3`).
 *
 * The URL grammar is `lib/query`'s; this file only names the keys this route
 * reads and turns them into the one API input. `q` and `project` are project
 * facets the service list contract already filters in SQL; `sort` is limited to
 * the columns `service.list` can order by.
 */
export const SERVICES_PAGE_SIZE = 50

/** `service.list` caps a page at 100 rows — the per-page deployment read uses the cap. */
const DEPLOYMENT_WINDOW = 100
const PROJECT_WINDOW = 100

/**
 * `status` is deliberately absent: `service.list` declares an `isActive` filter
 * but the repository has no resolver for it, so a `?status=` that reached the
 * API would come back unfiltered. Report: `apps/api/.../service.repository.ts`
 * must add the `isActive` branch before the switch filter can exist.
 */
export const servicesListQuerySchema = listQuerySchema.pick({
    q: true,
    project: true,
    sort: true,
    page: true,
})

export type ServicesListQuery = z.infer<typeof servicesListQuerySchema>

export type ServiceListInput = Parameters<
    typeof serviceEndpoints.crud.list.call
>[0]
export type PageDeploymentsInput = Parameters<
    typeof deploymentEndpoints.list.call
>[0]
export type ProjectNamesInput = Parameters<typeof projectEndpoints.list.call>[0]

/** Only the orders `service.list` can honour. `deployed`/`status` need a join the API lacks. */
export const SERVICES_SORT_OPTIONS = [
    { value: '', label: 'Newest first' },
    { value: 'name', label: 'Name A→Z' },
    { value: 'name.desc', label: 'Name Z→A' },
    { value: 'updated.desc', label: 'Recently updated' },
] as const

/** `?sort=` → the contract's `sortBy`/`sortDirection`; unknown keys fall back to the default. */
function sortOf(
    sort: string
): Pick<NonNullable<ServiceListInput['query']>, 'sortBy' | 'sortDirection'> {
    if (sort === 'name' || sort === 'name.desc') {
        return {
            sortBy: 'name',
            sortDirection: sort.endsWith('.desc') ? 'desc' : 'asc',
        }
    }
    if (sort === 'updated' || sort === 'updated.desc') {
        return {
            sortBy: 'updatedAt',
            sortDirection: sort.endsWith('.desc') ? 'desc' : 'asc',
        }
    }
    return {}
}

/** The one read: server search, server project filter, server sort, one page. */
export function servicesListInput(params: ServicesListQuery): ServiceListInput {
    const filter = {
        ...(params.q === ''
            ? {}
            : { name: { operator: 'ilike' as const, value: params.q } }),
        ...(params.project === ''
            ? {}
            : {
                  projectId: {
                      operator: 'eq' as const,
                      value: params.project,
                  },
              }),
    }
    return {
        query: {
            limit: SERVICES_PAGE_SIZE,
            offset: (params.page - 1) * SERVICES_PAGE_SIZE,
            ...sortOf(params.sort),
            ...(Object.keys(filter).length === 0 ? {} : { filter }),
        },
    }
}

/** The prefetch input for a cold load at the unfiltered URL. */
export function defaultServicesListInput(): ServiceListInput {
    return servicesListInput(servicesListQuerySchema.parse({}))
}

/**
 * Latest deployment per row, in one bounded read: the page's service ids, the
 * newest 100 runs across them. A service with no row in that window says so
 * ("None in the latest runs") instead of claiming it never deployed.
 *
 * Report: `service.list` returns no `latestDeployment` (unlike
 * `project.list`), so a truthful per-row read needs either one read per service
 * or this window.
 */
export function pageDeploymentsInput(
    serviceIds: readonly string[]
): PageDeploymentsInput {
    return {
        query: {
            limit: DEPLOYMENT_WINDOW,
            // The window is the newest N runs, not a page: the list owns paging.
            offset: 0,
            filter: {
                serviceId: { operator: 'in' as const, value: [...serviceIds] },
            },
        },
    }
}

/** Project names for exactly the rows on screen — never a 100-row guess. */
export function projectNamesInput(
    projectIds: readonly string[]
): ProjectNamesInput {
    return {
        query: {
            limit: PROJECT_WINDOW,
            offset: 0,
            filter: { id: { operator: 'in' as const, value: [...projectIds] } },
        },
    }
}

/** The filter select's options. Report: past 100 projects the select is incomplete. */
export const PROJECT_OPTIONS_INPUT: ProjectNamesInput = {
    query: {
        limit: PROJECT_WINDOW,
        offset: 0,
        sortBy: 'name',
        sortDirection: 'asc',
    },
}
