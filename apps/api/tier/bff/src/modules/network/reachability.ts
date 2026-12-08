import type {
    NetworkPublicAccessPoint,
    NetworkReachability,
    NetworkReachabilityMesh,
    NetworkReachabilityPeer,
} from '@deployer/bff-contracts'
import type { IngressState } from '@deployer/fleet-contracts'

import { failureReason } from './network-mappers'

/** The stored node network config, as the fleet's contract answers it. */
export type ReachabilityConfig = {
    nodeId: string
    publicAddress: string | null
    addressKind: 'ip' | 'hostname' | null
    updatedAt: string
}

/**
 * The public access point, structurally. It is a discriminated union in the
 * fleet; every arm shares these fields, and this screen reads no arm-specific
 * behaviour.
 */
export type PublicAccessPoint = {
    configured: boolean
    kind: 'ip' | 'hostname' | 'tunnel' | null
    address: string | null
    publicUrl: string | null
    providerId: string | null
    tunnelEnabled: boolean
    reachable: boolean | null
    lastCheckedAt: string | null
    latencyMs: number | null
    statusCode: number | null
    error: string | null
}

/** The three independent fleet reads the console composes. Null means "did not answer". */
export type ReachabilitySources = {
    config: ReachabilityConfig | null
    accessPoint: PublicAccessPoint | null
    ingress: Pick<IngressState, 'mesh'> | null
}

const SOURCE = {
    config: 'config',
    accessPoint: 'accessPoint',
    ingress: 'ingress',
} as const

type SourceName = (typeof SOURCE)[keyof typeof SOURCE]

/**
 * One probe/view of the node's reachability.
 *
 * ── WHY EVERY BLOCK IS INDEPENDENT ──────────────────────────────────────────
 * The address is stored in `node_network_config`; the access point is a live
 * check of the ingress lanes; the peers come from the mesh agent. One of those
 * can be down while the other two answer, and turning that into "everything is
 * empty" would hide the part that still works. Each missing source is named in
 * `notChecked`, the block it would have filled stays null/empty, and `detail`
 * carries the first reason. `stale: null` on an older fleet means "not
 * published", not "fresh".
 */
export function toNetworkReachability(
    sources: ReachabilitySources,
    now: Date
): NetworkReachability {
    const notChecked: SourceName[] = []
    if (sources.config === null) notChecked.push(SOURCE.config)
    if (sources.accessPoint === null) notChecked.push(SOURCE.accessPoint)
    if (sources.ingress === null) notChecked.push(SOURCE.ingress)

    const mesh = toMesh(sources.ingress)
    const peers =
        sources.ingress === null ? [] : sources.ingress.mesh.members.map(toPeer)

    return {
        config:
            sources.config === null
                ? null
                : {
                      nodeId: sources.config.nodeId,
                      publicAddress: sources.config.publicAddress,
                      addressKind: sources.config.addressKind,
                      updatedAt: sources.config.updatedAt,
                  },
        accessPoint:
            sources.accessPoint === null
                ? null
                : toAccessPoint(sources.accessPoint),
        peers,
        mesh,
        notChecked,
        detail: null,
        generatedAt: now.toISOString(),
    }
}

/**
 * The same shape with the reasons the reads failed. Kept separate from the
 * mapping so the "did it answer?" decision is one call per source and the
 * screen never has to infer it from emptiness.
 */
export function degradeReachability(
    state: NetworkReachability,
    failures: Readonly<Partial<Record<SourceName, unknown>>>
): NetworkReachability {
    // Fixed order, not object-key order: concurrent reads finish in any order, and
    // the sentence must name the same source on every refresh of the same failure.
    const ordered: readonly SourceName[] = [
        SOURCE.config,
        SOURCE.accessPoint,
        SOURCE.ingress,
    ]
    let reason: string | null = null
    for (const source of ordered) {
        const error = failures[source]
        if (error === undefined) continue
        reason = failureReason(error)
        break
    }
    return {
        ...state,
        detail: reason,
    }
}

function toAccessPoint(source: PublicAccessPoint): NetworkPublicAccessPoint {
    return {
        configured: source.configured,
        kind: source.kind,
        address: source.address,
        publicUrl: source.publicUrl,
        providerId: source.providerId,
        tunnelEnabled: source.tunnelEnabled,
        reachable: source.reachable,
        lastCheckedAt: source.lastCheckedAt,
        latencyMs: source.latencyMs,
        statusCode: source.statusCode,
        error: source.error,
    }
}

function toMesh(
    ingress: Pick<IngressState, 'mesh'> | null
): NetworkReachabilityMesh | null {
    if (ingress === null) return null
    const { mesh } = ingress
    return {
        available: mesh.available,
        health:
            mesh.health ?? (mesh.available ? null : ('unavailable' as const)),
        clusterId: mesh.clusterId,
        cidr: mesh.cidr,
        address: mesh.address,
        interfaceUp: mesh.interfaceUp,
        lastGossipAt: mesh.lastGossipAt,
        lastError: mesh.lastError,
    }
}

function toPeer(
    member: IngressState['mesh']['members'][number]
): NetworkReachabilityPeer {
    return {
        memberId: member.memberId,
        name: member.name,
        kind: member.kind,
        address: member.address,
        state: member.state,
        self: member.self,
        stale: member.stale ?? null,
        lastSeenAt: member.lastSeenAt ?? null,
        endpoints: member.endpoints.map((endpoint) => ({
            kind: endpoint.kind,
            address: endpoint.address,
        })),
        link: {
            path: member.link.path,
            endpoint: member.link.endpoint,
            latestHandshakeAt: member.link.latestHandshakeAt,
        },
    }
}
