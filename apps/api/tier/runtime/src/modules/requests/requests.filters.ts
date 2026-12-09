import type { RequestEventFilters, RequestEventRecord } from './requests.types'

function includesPath(path: string, wanted: string): boolean {
    return path.toLowerCase().includes(wanted.toLowerCase())
}

/**
 * The filter semantics the repository applies in SQL, as a pure function.
 *
 * Host, service and router are case-insensitive exact matches (DNS names and
 * Traefik names are case-insensitive in practice); path is a literal,
 * case-insensitive substring. `from` is inclusive and `to` is inclusive so a
 * single timestamp can be selected without an off-by-one.
 */
export function matchesRequestFilters(
    event: RequestEventRecord,
    filters: RequestEventFilters
): boolean {
    const at = event.occurredAt.getTime()
    if (at < filters.from.getTime() || at > filters.to.getTime()) return false
    if (filters.before !== undefined) {
        const before = filters.before.getTime()
        if (at > before) return false
        // Canonical lower-case UUIDs order the same way as Postgres's byte-wise
        // uuid comparison, so the SQL keyset and this predicate agree.
        if (
            at === before &&
            filters.beforeId !== undefined &&
            event.id >= filters.beforeId
        ) {
            return false
        }
    }
    if (
        filters.host !== undefined &&
        event.host.toLowerCase() !== filters.host.toLowerCase()
    ) {
        return false
    }
    if (filters.path !== undefined && !includesPath(event.path, filters.path)) {
        return false
    }
    if (
        filters.method !== undefined &&
        event.method.toUpperCase() !== filters.method.toUpperCase()
    ) {
        return false
    }
    if (filters.status !== undefined && event.status !== filters.status) {
        return false
    }
    if (
        filters.statusClass !== undefined &&
        event.statusClass !== filters.statusClass
    ) {
        return false
    }
    if (
        filters.service !== undefined &&
        (event.service ?? '').toLowerCase() !== filters.service.toLowerCase()
    ) {
        return false
    }
    if (
        filters.router !== undefined &&
        (event.router ?? '').toLowerCase() !== filters.router.toLowerCase()
    ) {
        return false
    }
    return true
}
