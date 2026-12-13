/**
 * A group rename changes its slug in the store before the router has moved to the new
 * address. For that moment the old path resolves to nothing; this record tells the
 * catch-all route that the miss is a rename in flight, not a deleted group.
 *
 * Module-level and dependency-free: the tree store owns the data, the route owns the URL,
 * and neither needs to know about the other to avoid the false "Nothing at this address".
 */

interface RenameIntent {
    readonly from: string
    readonly to: string
    readonly at: number
}

/** Long enough for a route transition, short enough that a real miss shows the empty state. */
const RENAME_TTL_MS = 10_000

let intent: RenameIntent | null = null

export function markGroupRename(from: string, to: string): void {
    intent = { from, to, at: Date.now() }
}

/** Whether `path` is the old address of a rename that started moments ago. */
export function isRenamingFrom(path: string): boolean {
    if (intent === null || intent.from !== path) return false
    if (Date.now() - intent.at <= RENAME_TTL_MS) return true
    intent = null
    return false
}

/** Clear the record when its source or destination resolves; no path clears it unconditionally. */
export function clearGroupRename(path?: string): void {
    if (
        intent !== null &&
        (path === undefined || intent.from === path || intent.to === path)
    )
        intent = null
}
