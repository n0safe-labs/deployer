/**
 * Path ownership for navigation.
 *
 * `/` matches only itself; everything else matches the exact path or a child
 * path. Kept in a plain module so the pure nav resolver and the client link can
 * share one rule.
 */
export function isActivePath(pathname: string, href: string): boolean {
    if (href === '/') return pathname === '/'
    return pathname === href || pathname.startsWith(`${href}/`)
}
