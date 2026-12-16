import {
    searchKinds,
    type SearchKind,
    type SearchResponse,
    type SearchResultItem,
} from '@deployer/bff-contracts/modules/search'

export { searchKinds }
export type {
    SearchKind,
    SearchRequestQuery,
    SearchResponse,
    SearchResultItem,
} from '@deployer/bff-contracts/modules/search'

/** How each result kind reads as a group heading in the palette and the results page. */
export const SEARCH_KIND_LABELS: Record<SearchKind, string> = {
    project: 'Projects',
    service: 'Services',
    release: 'Releases',
    database: 'Databases',
    domain: 'Domains',
    incident: 'Incidents',
    schedule: 'Schedules',
    preview: 'Previews',
    runbook: 'Runbooks',
    template: 'Templates',
}

/** `all` plus every kind, for the results page's kind filter. */
export const SEARCH_KIND_FILTERS = ['all', ...searchKinds] as const
export type SearchKindFilter = (typeof SEARCH_KIND_FILTERS)[number]

/** A URL filter value as a search kind, or undefined for `all`/unknown. */
export function searchKindOf(value: string): SearchKind | undefined {
    return value === 'all'
        ? undefined
        : searchKinds.find((kind) => kind === value)
}

/** The empty answer: what an empty query settles to without a request. */
export function emptySearchResponse(query: string): SearchResponse {
    return {
        query,
        total: 0,
        counts: Object.fromEntries(
            searchKinds.map((kind) => [kind, 0])
        ) as Record<SearchKind, number>,
        items: [],
    }
}

export interface SearchResultGroup {
    kind: SearchKind
    heading: string
    items: SearchResultItem[]
}

/**
 * Results grouped by kind, in `searchKinds` order, empty kinds dropped.
 *
 * The server already ranks within a kind (`score`); grouping here keeps
 * that order inside each group and only fixes the group order, so the
 * palette never re-sorts or re-scores what the server decided.
 */
export function groupSearchResults(
    items: readonly SearchResultItem[]
): SearchResultGroup[] {
    const byKind = new Map<SearchKind, SearchResultItem[]>()
    for (const item of items) {
        const group = byKind.get(item.kind) ?? []
        group.push(item)
        byKind.set(item.kind, group)
    }
    return searchKinds
        .filter((kind) => (byKind.get(kind)?.length ?? 0) > 0)
        .map((kind) => ({
            kind,
            heading: SEARCH_KIND_LABELS[kind],
            items: byKind.get(kind) ?? [],
        }))
}
