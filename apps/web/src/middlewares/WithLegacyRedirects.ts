import { NextFetchEvent, NextProxy, NextRequest, NextResponse } from 'next/server'

import { MiddlewareFactory } from './utils/types'

/**
 * One-hop legacy redirects for the wave-2 information architecture.
 *
 * The route tree shrank from 79 to 52 pages; old links, bookmarks and external
 * dashboards must keep working. Every rule is a 308 and lands directly on the
 * target — never on another redirect rule (no chains). Specific patterns run
 * before general ones.
 *
 * Targets are pages that exist today. Where the rework moves a surface
 * (`/settings/access`, `/settings/integrations`, `/auth/reset`), the rule points
 * at the nearest existing page until that route ships, so a bookmark never lands
 * on a 404.
 */
const EXACT: Record<string, string> = {
    '/dashboard/cluster': '/dashboard/nodes?tab=membership',
    '/dashboard/network/ingress': '/dashboard/network',
    '/dashboard/network/mesh': '/dashboard/nodes?tab=membership',
    '/dashboard/network/domains': '/dashboard/projects',
    '/dashboard/nodes/capacity': '/dashboard/nodes',
    '/dashboard/nodes/diagnostics': '/dashboard/nodes',
    '/dashboard/docker/networks': '/dashboard/docker/storage?kind=networks',
    '/dashboard/docker/volumes': '/dashboard/docker/storage?kind=volumes',
    '/dashboard/docker/shell': '/dashboard/docker',
    '/dashboard/settings/approvals': '/dashboard/operations?type=approval',
    '/dashboard/settings/audit': '/dashboard/operations/audit',
    '/dashboard/settings/maintenance': '/dashboard/settings',
    '/dashboard/settings/users': '/dashboard/settings',
    '/dashboard/settings/roles': '/dashboard/settings',
    '/dashboard/webhooks': '/dashboard/projects',
    '/dashboard/admin/providers': '/dashboard/settings',
    '/auth/signup': '/auth/signin',
    '/auth/me': '/dashboard/settings/account',
    // The error page is a sign-in state now: `?error=CODE` is read there.
    '/auth/error': '/auth/signin',
    // `forgot` + `reset-password` merge into `/auth/reset` (not built yet).
    '/auth/forgot-password': '/auth/signin',
    '/auth/reset-password': '/auth/signin',
    '/~offline': '/',
}

const PATTERNS: readonly [RegExp, (match: RegExpMatchArray) => string][] = [
    [
        /^\/dashboard\/projects\/([^/]+)\/configuration$/,
        (m) => `/dashboard/projects/${m[1]}/settings`,
    ],
    // `/projects/[id]/services` is deleted: one paged services index owns the
    // table, scoped by `?project=`.
    [
        /^\/dashboard\/projects\/([^/]+)\/services$/,
        (m) => `/dashboard/services?project=${m[1]}`,
    ],
    [
        /^\/dashboard\/projects\/([^/]+)\/dependencies$/,
        (m) => `/dashboard/services?project=${m[1]}`,
    ],
    [
        /^\/dashboard\/projects\/([^/]+)\/deployments$/,
        (m) => `/dashboard/deployments?project=${m[1]}`,
    ],
    // Team merges into project settings; its own tab is gone.
    [
        /^\/dashboard\/projects\/([^/]+)\/team$/,
        (m) => `/dashboard/projects/${m[1]}/settings?section=access`,
    ],
    [
        /^\/dashboard\/projects\/([^/]+)\/domains$/,
        (m) => `/dashboard/projects/${m[1]}/settings`,
    ],
    [
        /^\/dashboard\/projects\/([^/]+)\/secrets$/,
        (m) => `/dashboard/projects/${m[1]}/settings`,
    ],
    // The two-selected-rows compare route is deleted; the diff is a column mode
    // on the environments list (`?vs=`, wave 2).
    [
        /^\/dashboard\/projects\/([^/]+)\/environments\/compare$/,
        (m) => `/dashboard/projects/${m[1]}/environments`,
    ],
    [
        /^\/dashboard\/projects\/([^/]+)\/services\/([^/]+)\/monitoring$/,
        (m) => `/dashboard/projects/${m[1]}/services/${m[2]}`,
    ],
    [
        /^\/dashboard\/projects\/([^/]+)\/services\/([^/]+)\/previews$/,
        (m) => `/dashboard/deployments?service=${m[2]}`,
    ],
    [
        /^\/dashboard\/projects\/([^/]+)\/services\/([^/]+)\/deployments$/,
        (m) => `/dashboard/deployments?service=${m[2]}`,
    ],
    // Straight to the section that has content: `/configuration` itself only
    // redirects to `general`, which made this a two-hop 308.
    [
        /^\/dashboard\/projects\/([^/]+)\/services\/([^/]+)\/configuration\/preview$/,
        (m) =>
            `/dashboard/projects/${m[1]}/services/${m[2]}/configuration/general`,
    ],
    // DNS provider accounts are read on the DNS page now; the admin hub is gone.
    [/^\/dashboard\/admin\/providers\/dns.*$/, () => '/dashboard/network/dns'],
    [/^\/dashboard\/admin\/providers\/code.*$/, () => '/dashboard/settings'],
    // No `/dashboard/admin/**` page survives (the OAuth callbacks went with the
    // provider pages they served).
    [/^\/dashboard\/admin.*$/, () => '/dashboard/settings'],
]

function targetFor(pathname: string): string | null {
    const exact = EXACT[pathname]
    if (exact !== undefined) return exact
    for (const [pattern, build] of PATTERNS) {
        const match = pathname.match(pattern)
        if (match !== null) return build(match)
    }
    return null
}

const withLegacyRedirects: MiddlewareFactory = (next: NextProxy) => {
    return (request: NextRequest, event: NextFetchEvent) => {
        const target = targetFor(request.nextUrl.pathname)
        if (target === null) return next(request, event)

        // Keep filters/bookmarks when the target does not define its own query.
        const url = new URL(target, request.url)
        if (url.search === '') url.search = request.nextUrl.search
        return NextResponse.redirect(url, 308)
    }
}

export default withLegacyRedirects
