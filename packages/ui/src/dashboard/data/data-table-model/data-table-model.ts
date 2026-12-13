export type SortDirection = 'asc' | 'desc'

export interface SortState {
    /** The column id (and, by convention, the API's sort key). */
    id: string
    direction: SortDirection
}

/** Header click: unsorted -> ascending -> descending -> unsorted. Another column starts ascending. */
export function nextSort(
    current: SortState | null | undefined,
    id: string
): SortState | null {
    if (current?.id !== id) return { id, direction: 'asc' }
    return current.direction === 'asc' ? { id, direction: 'desc' } : null
}

export function ariaSort(
    current: SortState | null | undefined,
    id: string
): 'ascending' | 'descending' | 'none' {
    if (current?.id !== id) return 'none'
    return current.direction === 'asc' ? 'ascending' : 'descending'
}

/** "createdAt:desc" -> `{ id: 'createdAt', direction: 'desc' }`. Anything else is `null`. */
export function parseSort(raw: string | null | undefined): SortState | null {
    if (!raw) return null
    const at = raw.lastIndexOf(':')
    if (at <= 0) return null
    const id = raw.slice(0, at)
    const direction = raw.slice(at + 1)
    return direction === 'asc' || direction === 'desc'
        ? { id, direction }
        : null
}

export function serializeSort(
    sort: SortState | null | undefined
): string | null {
    return sort ? `${sort.id}:${sort.direction}` : null
}

export type SelectionState = 'none' | 'some' | 'all'

/** State of a select-all box for the given (selectable) row ids on the current page. */
export function selectionState(
    selected: ReadonlySet<string>,
    ids: readonly string[]
): SelectionState {
    if (ids.length === 0) return 'none'
    const count = ids.filter((id) => selected.has(id)).length
    if (count === 0) return 'none'
    return count === ids.length ? 'all' : 'some'
}

export function toggleId(
    selected: ReadonlySet<string>,
    id: string
): Set<string> {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
}

/** Select-all: everything selected -> deselect the page; otherwise select the whole page. */
export function toggleAll(
    selected: ReadonlySet<string>,
    ids: readonly string[]
): Set<string> {
    const next = new Set(selected)
    if (selectionState(selected, ids) === 'all') {
        for (const id of ids) next.delete(id)
    } else {
        for (const id of ids) next.add(id)
    }
    return next
}
