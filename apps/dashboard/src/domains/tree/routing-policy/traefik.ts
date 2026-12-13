import { internalName, pathOfNode, servicesBelow } from '../core/path'
import { resolveSetting } from '../settings-previews/settings'

import type { TreeState } from '../core/types'

/**
 * The request path generated from the tree. A public port gets a router, a host under the nearest
 * group domain, a certificate and a backend to the service's internal name. This is a preview:
 * nothing writes to Traefik yet, but the declaration and the rendered configuration cannot drift.
 */

export interface GeneratedRoute {
    serviceId: string
    path: string
    host: string
    port: number
    protocol: string
    internal: string
}

/** The base of an address while no domain is set: a placeholder, never a real host. */
export const FALLBACK_DOMAIN = 'example.internal'

export function generatedRoutes(
    state: TreeState,
    groupId: string
): GeneratedRoute[] {
    const groupDomain = resolveSetting(state, groupId, 'domains.domain')?.value
    const fallback =
        typeof groupDomain === 'string' ? groupDomain : FALLBACK_DOMAIN
    return servicesBelow(state, groupId).flatMap((service) => {
        const path = pathOfNode(state, service.id)
        const own = resolveSetting(state, service.id, 'domains.domain')?.value
        const domain = typeof own === 'string' ? own : fallback
        return state.ports
            .filter(
                (port) =>
                    port.serviceId === service.id &&
                    port.exposure.kind === 'public'
            )
            .map((port) => ({
                serviceId: service.id,
                path,
                host: `${service.slug}.${domain}`,
                port: port.number,
                protocol: port.protocol,
                internal: internalName(path),
            }))
    })
}

export function traefikConfig(state: TreeState, groupId: string): string {
    const routes = generatedRoutes(state, groupId)
    if (routes.length === 0) return '# No public port below this group.\n'
    const lines: string[] = ['http:', '  routers:']
    for (const route of routes) {
        lines.push(`    ${route.path.replaceAll('/', '-')}:`)
        lines.push(`      rule: Host(\`${route.host}\`)`)
        lines.push(`      entryPoints: [websecure]`)
        lines.push(`      service: ${route.path.replaceAll('/', '-')}`)
        lines.push('      tls: {}')
    }
    lines.push('  services:')
    for (const route of routes) {
        lines.push(`    ${route.path.replaceAll('/', '-')}:`)
        lines.push('      loadBalancer:')
        lines.push('        servers:')
        lines.push(
            `          - url: "${route.protocol === 'https' ? 'https' : 'http'}://${route.internal}:${String(route.port)}"`
        )
    }
    return `${lines.join('\n')}\n`
}
