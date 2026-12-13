import { pathOfGroup, pathOfService } from '../../core/path'

import type { TreeState } from '../../core/types'

/**
 * The pure side of the tree search: no React and no store, so the ranking can be checked by hand
 * in `tree-search.spec.ts` without loading the API client.
 */

export interface TreeMatch {
    kind: 'group' | 'service'
    id: string
    name: string
    /** `northwind/storefront/shop`. */
    path: string
    /** Lower is better: 0 name prefix, 1 path segment prefix, 2 substring. */
    rank: 0 | 1 | 2
}

/**
 * How well a name and path match a query, or null for no match. Case-insensitive.
 *
 *  0  the name starts with the query
 *  1  a path segment starts with the query
 *  2  the name or the path contains the query
 */
export function rankMatch(
    name: string,
    path: string,
    query: string
): 0 | 1 | 2 | null {
    const needle = query.trim().toLowerCase()
    if (needle === '') return 2
    const lowerName = name.toLowerCase()
    const lowerPath = path.toLowerCase()
    if (lowerName.startsWith(needle)) return 0
    if (lowerPath.split('/').some((segment) => segment.startsWith(needle)))
        return 1
    if (lowerName.includes(needle) || lowerPath.includes(needle)) return 2
    return null
}

/**
 * Groups and services matching `query`, best first (ties by path). An empty query returns
 * everything in path order. At most `limit` of EACH kind are returned.
 */
export function searchTree(
    state: TreeState,
    query: string,
    limit = 8
): TreeMatch[] {
    const matches: TreeMatch[] = []
    for (const group of state.groups) {
        const path = pathOfGroup(state, group.id)
        const rank = rankMatch(group.name, path, query)
        if (rank !== null)
            matches.push({
                kind: 'group',
                id: group.id,
                name: group.name,
                path,
                rank,
            })
    }
    for (const service of state.services) {
        const path = pathOfService(state, service.id)
        const rank = rankMatch(service.name, path, query)
        if (rank !== null)
            matches.push({
                kind: 'service',
                id: service.id,
                name: service.name,
                path,
                rank,
            })
    }
    matches.sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path))
    const taken = { group: 0, service: 0 }
    return matches.filter((match) => {
        if (taken[match.kind] >= limit) return false
        taken[match.kind] += 1
        return true
    })
}
