import z from 'zod/v4'

import type { projectWithStatsSchema } from '@deployer/contracts-entities'

import { parseSort } from '@/lib/query/grammar'

/**
 * A project as the list returns it: the row already carries its server-computed
 * `_count` and `latestDeployment`, so nothing here folds a 100-row window.
 */
export type ProjectRow = z.infer<typeof projectWithStatsSchema>

/** Rows per request. The contract's default is 20 and its ceiling 100. */
export const PROJECT_PAGE_SIZE = 20

/**
 * The sort fields the API accepts (`withSorting` in the list contract). The URL
 * grammar carries one key: `updatedAt.desc`, `name`, …
 */
export const PROJECT_SORT_FIELDS = {
    name: 'name',
    updatedAt: 'updatedAt',
    createdAt: 'createdAt',
} as const

export type ProjectSortField = keyof typeof PROJECT_SORT_FIELDS

/** `updatedAt.desc` — newest change first, the API's own default. */
export const PROJECT_SORT_DEFAULT = 'updatedAt.desc'

/**
 * `?sort=` → the API's `sortBy`/`sortDirection`. An unknown key falls back to
 * the default instead of sending a field the contract would reject.
 */
export function projectListSort(sort: string): {
    key: ProjectSortField
    dir: 'asc' | 'desc'
} {
    const parsed = parseSort(sort)
    const key =
        parsed !== null && parsed.key in PROJECT_SORT_FIELDS
            ? (parsed.key as ProjectSortField)
            : 'updatedAt'
    return { key, dir: parsed?.direction ?? 'desc' }
}

/**
 * The one mapping from URL state to the list contract, used by the server
 * loader and the client hook so both build the same query key.
 */
export function projectListInput({
    q,
    sort,
    page,
}: {
    q: string
    sort: string
    page: number
}) {
    const order = projectListSort(sort)
    const text = q.trim()
    return {
        query: {
            limit: PROJECT_PAGE_SIZE,
            offset: (Math.max(1, page) - 1) * PROJECT_PAGE_SIZE,
            sortBy: PROJECT_SORT_FIELDS[order.key],
            sortDirection: order.dir,
            ...(text === ''
                ? {}
                : {
                      filter: {
                          name: { operator: 'ilike' as const, value: text },
                      },
                  }),
        },
    }
}

/** A run has an address (wave-3 §2.2); the row links to it, not to the service. */
export function projectRunHref(deploymentId: string): string {
    return `/dashboard/deployments/${deploymentId}`
}

/**
 * "5 services and 2 environments" — the blast radius the delete dialog prints.
 * Both numbers come from the server `_count`; `—` is not an option on the one
 * action that cannot be undone, so a missing count is a contract bug, not a 0.
 */
export function projectDeleteScope(count: {
    services: number
    environments: number
}): string {
    const plural = (value: number, one: string, many: string) =>
        `${String(value)} ${value === 1 ? one : many}`
    return `${plural(count.services, 'service', 'services')} and ${plural(
        count.environments,
        'environment',
        'environments'
    )}`
}
