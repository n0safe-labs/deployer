export interface TabItem {
    href: string
    label: string
    /** A count shown as a small badge. */
    count?: number
    /** Match only this exact path (use for an "Overview" tab at the parent path). */
    exact?: boolean
}

/** Strip query, hash and a trailing slash (except for the root). */
export function normalizePath(path: string): string {
    const bare = path.split('#')[0]?.split('?')[0] ?? ''
    if (bare.length > 1 && bare.endsWith('/')) return bare.slice(0, -1)
    return bare === '' ? '/' : bare
}

/**
 * Which tab is current: the item whose path equals the current path, or is a parent of it; when
 * several match, the longest (most specific) wins, so `/projects/x` and `/projects/x/logs` can
 * both be tabs. Returns the item's `href`, or `undefined` if none match.
 */
export function pickCurrentTab(
    items: readonly TabItem[],
    current: string
): string | undefined {
    const here = normalizePath(current)
    let best: { href: string; length: number } | undefined
    for (const item of items) {
        const path = normalizePath(item.href)
        const matches =
            here === path ||
            (item.exact !== true && path !== '/' && here.startsWith(`${path}/`))
        if (matches && (best === undefined || path.length > best.length)) {
            best = { href: item.href, length: path.length }
        }
    }
    return best?.href
}
