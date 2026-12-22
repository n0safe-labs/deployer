import { domainError } from '@n0safe-labs/effect-core'

/**
 * The mesh-gateway edge refused because a dependency it needs is missing or
 * unusable: no member labelled `deployer.edge=gateway`, a gateway without a
 * declared public IPv4 address, an unreachable mesh agent, an overlay without
 * a mesh address, no DNS provider/zone owning the public domain, or an
 * unreadable platform route source.
 *
 * `dependency_missing` (424): the refusal names the dependency and the manual
 * path so an operator can fix it; no healthy status, DNS record or empty
 * success is fabricated in its place.
 */
export class MeshGatewayRefused extends domainError(
    'MeshGatewayRefused',
    'dependency_missing'
)<{
    readonly code: string
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string
}>() {
    override publicMessage() {
        return `Mesh gateway refused (${this.code}): ${this.reason} [dependency: ${this.dependency}; manual path: ${this.manualPath}]`
    }
}

/** Manual paths for the dependencies the provider checks. */
export const MESH_GATEWAY_MANUAL_PATHS = {
    members:
        'Fleet → Nodes → Labels: set deployer.edge=gateway on a VPS node, then declare its public IPv4 address in Network → Ingress & edge → node public addresses.',
    address:
        'Network → Ingress & edge → node public addresses: set a public IPv4 address on every node labelled deployer.edge=gateway.',
    agent: 'Check the mesh agent on the gateway node (node-agent logs / setup); the node door must answer before the gateway can serve traffic.',
    overlay:
        'Check the WireGuard overlay on the gateway node (Network → Mesh); the gateway needs a mesh address before Traefik can route tasks over the overlay.',
    route: 'Check the platform route source (global database) and the Traefik ingress supervisor logs; routes are served from Traefik’s public entrypoint over the overlay.',
} as const

/** The DNS refusal names the record the operator can create by hand. */
export function meshGatewayDnsManualPath(
    name: string,
    addresses: readonly string[]
): string {
    const contents =
        addresses.length > 0 ? addresses.join(', ') : '<gateway IPv4>'
    return `Settings → DNS providers: add an account that owns the zone for ${name.replace(/^\*\./, '')}, or create A ${name} → ${contents} manually.`
}
