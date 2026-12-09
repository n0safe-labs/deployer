/**
 * Where in the DASHBOARD a server-supplied link should land.
 *
 * Attention rows still carry hrefs written for the previous app
 * (`/dashboard/nodes/…`). v2 clients never see those: the BFF translates them
 * here, once, so a page that moves is one edit in this file and no client ever
 * links into the old app. Deleted together with the old routes.
 */
const ROUTES: readonly (readonly [prefix: string, to: string])[] = [
    ['/dashboard/nodes', '/fleet'],
    ['/dashboard/docker', '/fleet'],
    ['/dashboard/network', '/network'],
    ['/dashboard/operations', '/inbox'],
    ['/dashboard/deployments', '/releases'],
    ['/dashboard/projects', '/projects'],
    ['/dashboard/services', '/projects'],
    ['/dashboard/settings', '/settings'],
]

export function toDashboardRoute(href: string): string {
    for (const [prefix, to] of ROUTES) {
        // A legacy href may carry a query (`?type=approval`); the path before it is the match.
        if (
            href === prefix ||
            href.startsWith(`${prefix}/`) ||
            href.startsWith(`${prefix}?`)
        ) {
            return to
        }
    }
    // Already a v2 route (a run link carries `?run=`): leave it exactly as written.
    if (
        href.startsWith('/releases') ||
        href.startsWith('/services') ||
        href.startsWith('/groups')
    ) {
        return href
    }
    return '/'
}
