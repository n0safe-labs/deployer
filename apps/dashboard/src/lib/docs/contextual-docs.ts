/**
 * Contextual documentation lookup for the dashboard.
 *
 * Pure mapping and URL resolution only: no `process.env`, no React and no
 * fetches. The caller supplies the docs site base URL (from the app config
 * boundary, matching `NEXT_PUBLIC_DOC_URL`); when it is absent or invalid the
 * resolver refuses rather than fabricating a link. The docs site is a static
 * export with `trailingSlash: true`, so emitted page URLs carry a trailing
 * slash and resolve through object-store directory indexing.
 */

export const DOCS_BY_SURFACE = {
    board: '/docs/getting-started/your-first-hour',
    groups: '/docs/concepts/groups-and-settings',
    services: '/docs/concepts/services-and-components',
    infrastructure: '/docs/operate/the-infrastructure-graph',
    shared: '/docs/concepts/shared-and-internal',
    databases: '/docs/operate/data-and-backups',
    storage: '/docs/operate/data-and-backups',
    connectors: '/docs/operate/data-and-backups',
    importing: '/docs/operate/importing-compose',
    templates: '/docs/reference/primitives',
    releases: '/docs/operate/releases',
    releaseQueue: '/docs/operate/releases',
    releaseSets: '/docs/operate/releases',
    releasesInsights: '/docs/operate/rollouts-and-rollback',
    previews: '/docs/concepts/environments-and-previews',
    builds: '/docs/operate/releases',
    edge: '/docs/traffic/edge-protection',
    fleet: '/docs/organization/fleet-and-nodes',
    requests: '/docs/traffic/tracing-a-request',
    logs: '/docs/operate/monitoring-and-alerts',
    network: '/docs/traffic/request-path',
    networkCertificates: '/docs/traffic/domains-and-certificates',
    networkDns: '/docs/traffic/domains-and-certificates',
    networkRoutes: '/docs/traffic/routes-and-traffic-splits',
    networkMiddlewares: '/docs/traffic/edge-protection',
    networkTunnels: '/docs/traffic/edge-protection',
    networkProviders: '/docs/traffic/domains-and-certificates',
    access: '/docs/organization/people-and-access',
    accessReview: '/docs/organization/policies-and-governance',
    organizations: '/docs/organization/people-and-access',
    audit: '/docs/organization/policies-and-governance',
    approvals: '/docs/organization/policies-and-governance',
    metrics: '/docs/operate/monitoring-and-alerts',
    metricsTraces: '/docs/traffic/tracing-a-request',
    monitoringHeartbeats: '/docs/operate/monitoring-and-alerts',
    platformHealth: '/docs/operate/monitoring-and-alerts',
    backups: '/docs/operate/data-and-backups',
    inbox: '/docs/operate/monitoring-and-alerts',
    notifications: '/docs/operate/monitoring-and-alerts',
    settingsCompany: '/docs/concepts/groups-and-settings',
    settingsAccount: '/docs/organization/people-and-access',
    settingsAuthentication: '/docs/organization/people-and-access',
    settingsEnvironments: '/docs/concepts/environments-and-previews',
    settingsConfigRepo: '/docs/concepts/groups-and-settings',
    settingsSecrets: '/docs/operate/variables-and-secrets',
    settingsWorkloadIdentity: '/docs/operate/variables-and-secrets',
    settingsNotifications: '/docs/operate/monitoring-and-alerts',
    settingsAlerts: '/docs/operate/monitoring-and-alerts',
    settingsEmail: '/docs/operate/monitoring-and-alerts',
    settingsOnCall: '/docs/operate/monitoring-and-alerts',
    settingsStatusPage: '/docs/operate/monitoring-and-alerts',
    settingsLogDrains: '/docs/operate/monitoring-and-alerts',
    settingsRetention: '/docs/operate/monitoring-and-alerts',
    settingsAuditStreams: '/docs/organization/policies-and-governance',
    settingsKubernetes: '/docs/reference/kubernetes-gcp-traefik',
    settingsNode: '/docs/organization/fleet-and-nodes',
    settingsBuildServers: '/docs/organization/fleet-and-nodes',
    settingsUsage: '/docs/operate/cost-and-usage',
    settingsMetering: '/docs/operate/cost-and-usage',
    settingsRegistries: '/docs/reference/providers-builders-runners',
    settingsIntegrations: '/docs/reference/providers-builders-runners',
    settingsFlags: '/docs/operate/rollouts-and-rollback',
    securitySecretRotation: '/docs/operate/variables-and-secrets',
    stacks: '/docs/operate/importing-compose',
} as const satisfies Record<string, `/docs/${string}`>

export type DocsSurface = keyof typeof DOCS_BY_SURFACE

interface RouteRule {
    readonly prefix: string
    readonly surface: DocsSurface
}

/**
 * Route prefixes that own a contextual docs target. Longest matching prefix
 * wins on segment boundaries, so `/releases/previews` beats `/releases`.
 * Prefixes without a docs target stay unmapped on purpose.
 */
const ROUTE_RULES: readonly RouteRule[] = [
    { prefix: '/groups', surface: 'groups' },
    { prefix: '/projects', surface: 'groups' },
    { prefix: '/services', surface: 'services' },
    { prefix: '/infrastructure', surface: 'infrastructure' },
    { prefix: '/shared', surface: 'shared' },
    { prefix: '/databases', surface: 'databases' },
    { prefix: '/storage', surface: 'storage' },
    { prefix: '/connectors', surface: 'connectors' },
    { prefix: '/import', surface: 'importing' },
    { prefix: '/stacks', surface: 'stacks' },
    { prefix: '/templates', surface: 'templates' },
    { prefix: '/releases/queue', surface: 'releaseQueue' },
    { prefix: '/releases/sets', surface: 'releaseSets' },
    { prefix: '/releases/insights', surface: 'releasesInsights' },
    { prefix: '/releases/previews', surface: 'previews' },
    { prefix: '/releases', surface: 'releases' },
    { prefix: '/previews', surface: 'previews' },
    { prefix: '/builds', surface: 'builds' },
    { prefix: '/edge', surface: 'edge' },
    { prefix: '/fleet', surface: 'fleet' },
    { prefix: '/requests', surface: 'requests' },
    { prefix: '/logs', surface: 'logs' },
    { prefix: '/network/certificates', surface: 'networkCertificates' },
    { prefix: '/network/dns', surface: 'networkDns' },
    { prefix: '/network/routes', surface: 'networkRoutes' },
    { prefix: '/network/middlewares', surface: 'networkMiddlewares' },
    { prefix: '/network/tunnels', surface: 'networkTunnels' },
    { prefix: '/network/providers', surface: 'networkProviders' },
    { prefix: '/network', surface: 'network' },
    { prefix: '/access/review', surface: 'accessReview' },
    { prefix: '/access', surface: 'access' },
    { prefix: '/organizations', surface: 'organizations' },
    { prefix: '/audit', surface: 'audit' },
    { prefix: '/approvals', surface: 'approvals' },
    { prefix: '/metrics/traces', surface: 'metricsTraces' },
    { prefix: '/metrics', surface: 'metrics' },
    { prefix: '/monitoring/heartbeats', surface: 'monitoringHeartbeats' },
    { prefix: '/platform-health', surface: 'platformHealth' },
    { prefix: '/backups', surface: 'backups' },
    { prefix: '/inbox', surface: 'inbox' },
    { prefix: '/notifications', surface: 'notifications' },
    { prefix: '/settings/company', surface: 'settingsCompany' },
    { prefix: '/settings/account', surface: 'settingsAccount' },
    { prefix: '/settings/authentication', surface: 'settingsAuthentication' },
    { prefix: '/settings/environments', surface: 'settingsEnvironments' },
    { prefix: '/settings/config-repo', surface: 'settingsConfigRepo' },
    { prefix: '/settings/secrets', surface: 'settingsSecrets' },
    {
        prefix: '/settings/workload-identity',
        surface: 'settingsWorkloadIdentity',
    },
    { prefix: '/settings/notifications', surface: 'settingsNotifications' },
    { prefix: '/settings/alerts', surface: 'settingsAlerts' },
    { prefix: '/settings/email', surface: 'settingsEmail' },
    { prefix: '/settings/on-call', surface: 'settingsOnCall' },
    { prefix: '/settings/status-page', surface: 'settingsStatusPage' },
    { prefix: '/settings/log-drains', surface: 'settingsLogDrains' },
    { prefix: '/settings/retention', surface: 'settingsRetention' },
    { prefix: '/settings/audit-streams', surface: 'settingsAuditStreams' },
    { prefix: '/settings/kubernetes', surface: 'settingsKubernetes' },
    { prefix: '/settings/node', surface: 'settingsNode' },
    { prefix: '/settings/build-servers', surface: 'settingsBuildServers' },
    { prefix: '/settings/usage', surface: 'settingsUsage' },
    { prefix: '/settings/metering', surface: 'settingsMetering' },
    { prefix: '/settings/registries', surface: 'settingsRegistries' },
    { prefix: '/settings/integrations', surface: 'settingsIntegrations' },
    { prefix: '/settings/flags', surface: 'settingsFlags' },
    { prefix: '/security/secret-rotation', surface: 'securitySecretRotation' },
]

const DOC_PATH_PATTERN = /^\/docs(?:\/[a-z0-9][a-z0-9-]*)*$/

function normalizePathname(pathname: string): string {
    const withoutQuery = pathname.split(/[?#]/, 1)[0] ?? ''
    const withLeading = withoutQuery.startsWith('/')
        ? withoutQuery
        : `/${withoutQuery}`
    return withLeading === '/' ? '/' : withLeading.replace(/\/+$/, '')
}

function matchesPrefix(pathname: string, prefix: string): boolean {
    return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

/** The docs surface for a dashboard pathname, or null when none maps. */
export function docsSurfaceForPathname(pathname: string): DocsSurface | null {
    const normalized = normalizePathname(pathname)
    if (normalized === '/') return 'board'

    let best: { surface: DocsSurface; length: number } | null = null
    for (const rule of ROUTE_RULES) {
        if (!matchesPrefix(normalized, rule.prefix)) continue
        if (best === null || rule.prefix.length > best.length) {
            best = { surface: rule.surface, length: rule.prefix.length }
        }
    }
    return best?.surface ?? null
}

/** The portal path for a mapped surface, e.g. `/docs/operate/releases`. */
export function docsPathForSurface(surface: DocsSurface): string {
    return DOCS_BY_SURFACE[surface]
}

/** The portal path for a dashboard pathname, or null when it has no mapping. */
export function docsPathForPathname(pathname: string): string | null {
    const surface = docsSurfaceForPathname(pathname)
    return surface === null ? null : docsPathForSurface(surface)
}

/**
 * Validate and normalise the docs site base URL. Mirrors the
 * `NEXT_PUBLIC_DOC_URL` convention (trimmed trailing slash, http/https only);
 * missing, malformed or non-web URLs return null so no dead link is rendered.
 */
export function normalizeDocsBaseUrl(
    baseUrl: string | null | undefined
): string | null {
    if (typeof baseUrl !== 'string') return null
    const trimmed = baseUrl.trim()
    if (trimmed === '') return null
    let parsed: URL
    try {
        parsed = new URL(trimmed)
    } catch {
        return null
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (parsed.username !== '' || parsed.password !== '') return null
    const path = parsed.pathname.replace(/\/+$/, '')
    return `${parsed.origin}${path}`
}

/** A validated portal path (`/docs` or `/docs/...`), or null for anything else. */
export function normalizeDocsPath(docPath: string): string | null {
    const trimmed = docPath.trim().replace(/\/+$/, '')
    if (!DOC_PATH_PATTERN.test(trimmed)) return null
    return trimmed
}

/**
 * Absolute docs URL for a portal path. Returns null when the base URL or path
 * is invalid, or when no base URL is configured — callers render nothing.
 */
export function resolveDocsHref(
    docPath: string,
    baseUrl: string | null | undefined
): string | null {
    const base = normalizeDocsBaseUrl(baseUrl)
    if (base === null) return null
    const path = normalizeDocsPath(docPath)
    if (path === null) return null
    return `${base}${path}/`
}

/** Absolute URL for the docs portal home (`/docs/`), or null when unset. */
export function resolveDocsHomeHref(
    baseUrl: string | null | undefined
): string | null {
    return resolveDocsHref('/docs', baseUrl)
}

export type ContextualDocsResult =
    | {
          readonly state: 'ready'
          readonly surface: DocsSurface
          readonly path: string
          readonly href: string
      }
    | {
          readonly state: 'unmapped'
          readonly pathname: string
      }
    | {
          readonly state: 'unconfigured'
          readonly surface: DocsSurface
          readonly path: string
          readonly pathname: string
      }

/**
 * Resolve the contextual docs link for a dashboard pathname: the pure decision
 * the shell component uses. Unmapped routes and a missing docs base URL are
 * explicit states, never a fallback link.
 */
export function resolveContextualDocs(
    pathname: string,
    baseUrl: string | null | undefined
): ContextualDocsResult {
    const normalized = normalizePathname(pathname)
    const surface = docsSurfaceForPathname(normalized)
    if (surface === null) return { state: 'unmapped', pathname: normalized }
    const path = docsPathForSurface(surface)
    const href = resolveDocsHref(path, baseUrl)
    if (href === null) {
        return { state: 'unconfigured', surface, path, pathname: normalized }
    }
    return { state: 'ready', surface, path, href }
}
