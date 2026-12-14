import { isIP } from 'node:net'

import type { SupervisedRoute } from '@deployer/shared/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service'

/**
 * Turning published routes into probe targets.
 *
 * ── WHY THE INPUT IS ROUTES, NOT URLS ──────────────────────────────────────
 * A target is derived from the ingress the platform itself publishes: a verified custom
 * domain mapping that the route source already resolved to a live container. The checker
 * never accepts a URL from a caller, so there is no "probe this address" path to abuse.
 *
 * ── WHY ONLY PUBLIC CUSTOM DOMAINS ─────────────────────────────────────────
 * Generated lane labels (`<service>.<private domain>`) are internal names, and a
 * deployment's backend URL is where traffic lands AFTER the edge. Probing either would
 * test infrastructure the public page is not making a promise about. The route that
 * carries a real public hostname is the only one a visitor can reach.
 */

export type StatusCheckTarget = {
    readonly serviceId: string
    readonly host: string
    readonly path: string | null
    readonly url: string
}

/** The deployment fact the resolver needs: a container name and the service that owns it. */
export type StatusCheckDeployment = {
    readonly containerName: string
    readonly serviceId: string
}

export const NO_PUBLISHED_ROUTE_REASON =
    'No verified public domain route points at this service yet.'
export const ROUTES_UNAVAILABLE_REASON =
    'The published routes could not be read, so the checker has no target.'

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const PATH = /^\/[A-Za-z0-9._~/-]*$/

/**
 * Whether a host is a public DNS name this process may open a TLS connection to.
 *
 * The route source already filters to verified domains, but a stored row is data, not a
 * proof: an IP literal, a single-label name, `localhost` or a `.local`/`.internal` name
 * must never become a probe even if it somehow appears in the route list. This is the
 * last guard before the socket opens, and it is deliberately about the HOST — the path
 * and scheme are fixed by the caller below.
 *
 * This is a syntactic check only, because building a target is synchronous. The probe
 * resolves the name again immediately before dialling and refuses any non-public
 * answer (`resolveNotificationTarget`); a stored route is data, not a proof that the
 * name still points at public space.
 */
export function isProbeableHost(host: string): boolean {
    const value = host.trim().toLowerCase()
    if (value === '' || value.length > 253) return false
    if (value.endsWith('.')) return false
    if (isIP(value) !== 0) return false
    if (value === 'localhost' || value.endsWith('.localhost')) return false
    for (const suffix of [
        '.local',
        '.internal',
        '.home.arpa',
        '.lan',
        '.intranet',
    ]) {
        if (value.endsWith(suffix)) return false
    }
    const labels = value.split('.')
    if (labels.length < 2) return false
    return labels.every((label) => LABEL.test(label))
}

/** A path the route source may have bound a host under, or null for the whole host. */
export function isProbeablePath(path: string | null): boolean {
    if (path === null || path === '') return true
    if (path.length > 255) return false
    if (!PATH.test(path)) return false
    return !path.split('/').includes('..')
}

/**
 * The URL the checker probes: HTTPS on the published host, at the mapping's base path.
 *
 * HTTPS is not configurable. The feature's certificate reading only makes sense on TLS,
 * and a published custom domain is the edge's HTTPS route; a plaintext fallback would
 * report a different address than the one visitors use.
 */
export function buildProbeTarget(
    host: string,
    basePath: string | null
): { host: string; path: string | null; url: string } | null {
    const normalizedHost = host.trim().toLowerCase()
    if (!isProbeableHost(normalizedHost)) return null
    if (!isProbeablePath(basePath)) return null
    const path = basePath === null || basePath === '' ? null : basePath
    return {
        host: normalizedHost,
        path,
        url: `https://${normalizedHost}${path ?? '/'}`,
    }
}

function targetContainerNames(route: SupervisedRoute): string[] {
    switch (route.target.kind) {
        case 'container':
            return [route.target.name]
        case 'weighted':
            return route.target.servers.map((server) => server.name)
        case 'api':
        case 'url':
            return []
    }
}

/**
 * One route per service, from routes and the deployment rows that bind a container to
 * its service.
 *
 * `deployments` is newest-first; the first row naming a container wins, which is the
 * same "newest successful deployment" rule the route source used to choose the target.
 * A service whose only routes are internal or URL-backed simply does not appear.
 */
export function resolveStatusCheckTargets(
    routes: readonly SupervisedRoute[],
    deployments: readonly StatusCheckDeployment[]
): Map<string, StatusCheckTarget> {
    const serviceByContainer = new Map<string, string>()
    for (const deployment of deployments) {
        const container = deployment.containerName.trim()
        if (container === '' || serviceByContainer.has(container)) continue
        serviceByContainer.set(container, deployment.serviceId)
    }

    const targets = new Map<string, StatusCheckTarget>()
    for (const route of routes) {
        if (route.source !== 'custom-domain') continue
        if (route.visibility !== 'public') continue
        if (route.hosts.length === 0) continue
        const serviceIds = new Set<string>()
        for (const container of targetContainerNames(route)) {
            const serviceId = serviceByContainer.get(container)
            if (serviceId !== undefined) serviceIds.add(serviceId)
        }
        if (serviceIds.size === 0) continue
        const host = route.hosts[0]
        if (host === undefined) continue
        const target = buildProbeTarget(host, route.basePath ?? null)
        if (target === null) continue
        for (const serviceId of serviceIds) {
            if (targets.has(serviceId)) continue
            targets.set(serviceId, { serviceId, ...target })
        }
    }
    return targets
}
