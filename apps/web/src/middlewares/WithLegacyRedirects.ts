import { NextFetchEvent, NextProxy, NextRequest, NextResponse } from 'next/server'

import { MiddlewareFactory } from './utils/types'

/**
 * One-hop legacy redirects for the wave-2 information architecture.
 *
 * The route tree shrank from 79 to 52 pages; old links, bookmarks and external
 * dashboards must keep working. Every rule is a 308 and lands directly on the
 * target (no chains). Specific patterns run before general ones.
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
    '/dashboard/admin/providers': '/dashboard/settings',
    '/auth/signup': '/auth/signin',
    '/auth/me': '/dashboard/settings/account',
    '/~offline': '/',
}

const PATTERNS: readonly [RegExp, (match: RegExpMatchArray) => string][] = [
    [
        /^\/dashboard\/projects\/([^/]+)\/configuration$/,
        (m) => `/dashboard/projects/${m[1]}/settings`,
    ],
    [
        /^\/dashboard\/projects\/([^/]+)\/dependencies$/,
        (m) => `/dashboard/projects/${m[1]}/services?view=graph`,
    ],
    [
        /^\/dashboard\/projects\/([^/]+)\/deployments$/,
        (m) => `/dashboard/deployments?project=${m[1]}`,
    ],
    [
        /^\/dashboard\/projects\/([^/]+)\/domains$/,
        (m) => `/dashboard/projects/${m[1]}/settings`,
    ],
    [
        /^\/dashboard\/projects\/([^/]+)\/secrets$/,
        (m) => `/dashboard/projects/${m[1]}/settings`,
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
    [
        /^\/dashboard\/projects\/([^/]+)\/services\/([^/]+)\/configuration\/preview$/,
        (m) => `/dashboard/projects/${m[1]}/services/${m[2]}/configuration`,
    ],
    [
        /^\/dashboard\/admin\/providers\/dns\/cloudflare\/([^/]+)$/,
        (m) => `/dashboard/network/dns?provider=${m[1]}`,
    ],
    [/^\/dashboard\/admin\/providers\/dns.*$/, () => '/dashboard/network/dns'],
    [/^\/dashboard\/admin\/providers\/code.*$/, () => '/dashboard/settings'],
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
