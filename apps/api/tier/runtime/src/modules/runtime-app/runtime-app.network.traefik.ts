import {
    normalizeHostname,
    normalizePathPrefix,
    normalizeScheme,
} from './runtime-app.network.rules'

export const RUNTIME_APP_TRAEFIK_HOSTNAME_PROVIDER = 'traefik'
export const RUNTIME_APP_HOSTNAME_ROUTE_PRIORITY = 100
export const RUNTIME_APP_HOSTNAME_PATH_PRIORITY_BASE = 1000

export type TraefikHostnameRouteRules =
    | {
          readonly ok: true
          readonly host: string
          readonly hostRule: string
          readonly pathPrefix: string
          readonly pathRule: string | null
          readonly entryPoint: 'web' | 'websecure'
          readonly priority: number
      }
    | { readonly ok: false; readonly message: string }

/**
 * Pure Traefik domain-route plan for one verified workload hostname.
 * Reuses the same host/path/priority grammar as the shared DomainRoutingService.
 */
export function buildTraefikHostnameRouteRules(input: {
    readonly host: string
    readonly pathPrefix: string
    readonly scheme: string
}): TraefikHostnameRouteRules {
    const hostResult = normalizeHostname(input.host)
    if (!hostResult.ok) {
        return { ok: false, message: hostResult.message }
    }
    const pathResult = normalizePathPrefix(input.pathPrefix)
    if (!pathResult.ok) {
        return { ok: false, message: pathResult.message }
    }
    const schemeResult = normalizeScheme(input.scheme)
    if (!schemeResult.ok) {
        return { ok: false, message: schemeResult.message }
    }
    const host = hostResult.value
    const pathPrefix = pathResult.value
    return {
        ok: true,
        host,
        hostRule: `Host(\`${host}\`)`,
        pathPrefix,
        pathRule: pathPrefix === '/' ? null : `PathPrefix(\`${pathPrefix}\`)`,
        entryPoint: schemeResult.value === 'https' ? 'websecure' : 'web',
        priority:
            pathPrefix === '/'
                ? RUNTIME_APP_HOSTNAME_ROUTE_PRIORITY
                : RUNTIME_APP_HOSTNAME_PATH_PRIORITY_BASE + pathPrefix.length,
    }
}

export function parseTraefikHostnameRouteRef(
    ref: string | null | undefined
): { readonly configId: string; readonly routeId: string } | null {
    if (typeof ref !== 'string') return null
    const trimmed = ref.trim()
    if (trimmed === '' || trimmed.length > 512) return null
    const parts = trimmed.split(':')
    if (parts.length !== 2) return null
    const configId = parts[0]?.trim() ?? ''
    const routeId = parts[1]?.trim() ?? ''
    if (configId === '' || routeId === '') return null
    return { configId, routeId }
}

export function encodeTraefikHostnameRouteRef(
    configId: string,
    routeId: string
): string {
    return `${configId}:${routeId}`
}

const HOST_RULE_PATTERN = /^Host\(\s*`([^`]+)`\s*\)$/
const PATH_RULE_PATTERN = /^PathPrefix\(\s*`([^`]+)`\s*\)$/

export function traefikRouteHostOf(hostRule: string): string | null {
    const match = HOST_RULE_PATTERN.exec(hostRule.trim())
    return match?.[1]?.trim().toLowerCase() ?? null
}

export function traefikRoutePathOf(
    pathRule: string | null | undefined
): string | null {
    if (pathRule === null || pathRule === undefined) return '/'
    const trimmed = pathRule.trim()
    if (trimmed === '') return '/'
    const match = PATH_RULE_PATTERN.exec(trimmed)
    return match?.[1]?.trim() ?? null
}

export function traefikHostnameRouteMatches(
    route: {
        readonly hostRule: string
        readonly pathRule?: string | null
    },
    rules: {
        readonly host: string
        readonly pathPrefix: string
    }
): boolean {
    return (
        traefikRouteHostOf(route.hostRule) === rules.host &&
        traefikRoutePathOf(route.pathRule) === rules.pathPrefix
    )
}
