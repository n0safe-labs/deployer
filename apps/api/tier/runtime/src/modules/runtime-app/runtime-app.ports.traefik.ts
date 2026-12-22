import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import { normalizePublicHost } from './runtime-app.ports.rules'

export const RUNTIME_APP_TRAEFIK_PORT_PROVIDER = 'traefik'
export const RUNTIME_APP_PORT_ROUTE_NAME_PREFIX = 'runtime-port-'
export const RUNTIME_APP_PORT_ROUTE_PRIORITY = 200

const NODE_HOST_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,251}[A-Za-z0-9])?$/
const HOST_RULE_PATTERN = /^Host\(\s*`([^`]+)`\s*\)$/

export type TraefikPortHostRule =
    | { readonly ok: true; readonly host: string; readonly hostRule: string }
    | { readonly ok: false; readonly message: string }

export function buildTraefikPortHostRule(
    rawHost: string | null | undefined
): TraefikPortHostRule {
    if (typeof rawHost !== 'string') {
        return {
            ok: false,
            message: 'Public host is required to route the public port',
        }
    }
    const host = normalizePublicHost(rawHost)
    if (host === null) {
        return {
            ok: false,
            message: 'Public host must be a valid DNS hostname',
        }
    }
    return { ok: true, host, hostRule: `Host(\`${host}\`)` }
}

export function traefikPortRouteName(publicationId: string): string | null {
    const id = typeof publicationId === 'string' ? publicationId.trim() : ''
    if (id === '') return null
    return `${RUNTIME_APP_PORT_ROUTE_NAME_PREFIX}${id}`
}

/**
 * Target URL for a child/sidecar port. Only a node hostname/IP and a valid
 * port are routable through the shared Traefik HTTP adapter; anything else is
 * refused instead of guessing a backend.
 */
export function traefikPortTargetUrl(input: {
    readonly nodeId: string
    readonly targetPort: number
}): string | null {
    const nodeId = typeof input.nodeId === 'string' ? input.nodeId.trim() : ''
    if (
        nodeId.length === 0 ||
        nodeId.length > 253 ||
        nodeId.includes('..') ||
        !NODE_HOST_PATTERN.test(nodeId)
    ) {
        return null
    }
    if (
        !Number.isInteger(input.targetPort) ||
        input.targetPort < 1 ||
        input.targetPort > 65535
    ) {
        return null
    }
    return `http://${nodeId}:${String(input.targetPort)}`
}

export function traefikPortEntryPoint(
    publicUrl: string | null | undefined
): 'web' | 'websecure' {
    if (typeof publicUrl === 'string' && publicUrl.trim() !== '') {
        try {
            const parsed = new URL(publicUrl.trim())
            if (parsed.protocol === 'http:') return 'web'
        } catch {
            return 'websecure'
        }
    }
    return 'websecure'
}

export function traefikPortRouteHostOf(hostRule: string): string | null {
    const match = HOST_RULE_PATTERN.exec(hostRule.trim())
    return match?.[1]?.trim().toLowerCase() ?? null
}

export function traefikPortRouteMatchesPublicHost(
    route: {
        readonly hostRule: string
        readonly pathRule?: string | null
    },
    host: string
): boolean {
    const pathRule = route.pathRule?.trim() ?? ''
    if (pathRule !== '') return false
    return traefikPortRouteHostOf(route.hostRule) === host
}

/** Defense in depth: the publication must belong to the calling workload scope. */
export function runtimeAppPortPublicationScopeMessage(
    claims: WorkloadAssertionClaims,
    publication: {
        readonly organizationId: string
        readonly serviceId: string
        readonly deploymentId: string
        readonly workloadId: string
    }
): string | null {
    if (
        claims.organizationId === publication.organizationId &&
        claims.serviceId === publication.serviceId &&
        claims.deploymentId === publication.deploymentId &&
        claims.sub === publication.workloadId
    ) {
        return null
    }
    return 'Public port publication scope does not match the workload claims'
}
