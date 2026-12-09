import type { DockerodeNodeSummary } from '@deployer/contracts-entities'
import { SWARM_NODE_LABEL_REGION } from '@deployer/node-state'

/**
 * Cloud-server → swarm-node region labelling.
 *
 * A cloud server knows the region it was created in; the swarm node label is what
 * placement reads. Matching is by exact facts only — the server id label the
 * platform can stamp, the node's advertised address, or the hostname — and an
 * unmatched or ambiguous server is SKIPPED, never guessed.
 *
 * A non-empty region that disagrees with the cloud server is an operator fact:
 * it is reported as a conflict and left untouched. Only an EMPTY region is
 * filled automatically.
 */

/** The cloud-server columns this policy reads. The row type is structurally compatible. */
export type RegionLabelServer = {
    readonly id: string
    readonly name: string
    readonly region: string
    readonly ipv4: string | null
    /** `destroyed` rows are historical; their address may already belong to another machine. */
    readonly status?: string
    readonly destroyedAt?: Date | string | null
}

export type RegionLabelPatch = {
    readonly nodeId: string
    readonly region: string
    readonly currentRegion: string
}

export type RegionLabelSkipReason =
    'missing-address' | 'missing-region' | 'no-matching-node' | 'ambiguous-node'

export type RegionLabelSkip = {
    readonly serverId: string
    readonly nodeId: string | null
    readonly reason: RegionLabelSkipReason
    readonly detail: string
}

export type RegionLabelConflict = {
    /** Null when the conflict was discovered during an apply-time re-inspect. */
    readonly serverId: string | null
    readonly nodeId: string
    readonly region: string
    readonly currentRegion: string
    readonly reason: string
}

export type RegionLabelPlan = {
    readonly patches: readonly RegionLabelPatch[]
    readonly skipped: readonly RegionLabelSkip[]
    readonly conflicts: readonly RegionLabelConflict[]
}

/** Exact server id labels an operator (or a future provisioner) may stamp on the node. */
const SERVER_ID_LABELS = [
    'deployer.cloud.server.id',
    'deployer.cloud.server_id',
] as const

const regionOf = (node: DockerodeNodeSummary): string =>
    (node.Spec.Labels[SWARM_NODE_LABEL_REGION] ?? '').trim()

function hostnameOf(node: DockerodeNodeSummary): string {
    return (node.Description.Hostname || node.Spec.Name).trim().toLowerCase()
}

function nodeForServer(
    server: RegionLabelServer,
    nodes: readonly DockerodeNodeSummary[]
):
    | { node: DockerodeNodeSummary }
    | { reason: RegionLabelSkipReason; detail: string } {
    const byServerId = nodes.filter((node) =>
        SERVER_ID_LABELS.some((label) => node.Spec.Labels[label] === server.id)
    )
    if (byServerId.length === 1) {
        const node = byServerId[0]
        if (node !== undefined) return { node }
    }
    if (byServerId.length > 1) {
        return {
            reason: 'ambiguous-node',
            detail: `${String(byServerId.length)} swarm nodes carry the cloud server id label for ${server.id}.`,
        }
    }

    const address = (server.ipv4 ?? '').trim()
    if (address !== '') {
        const byAddress = nodes.filter(
            (node) => (node.Status.Addr ?? '').trim() === address
        )
        if (byAddress.length === 1) {
            const node = byAddress[0]
            if (node !== undefined) return { node }
        }
        if (byAddress.length > 1) {
            return {
                reason: 'ambiguous-node',
                detail: `${String(byAddress.length)} swarm nodes advertise ${address}.`,
            }
        }
    }

    const name = server.name.trim().toLowerCase()
    if (name !== '') {
        const byHostname = nodes.filter((node) => hostnameOf(node) === name)
        if (byHostname.length === 1) {
            const node = byHostname[0]
            if (node !== undefined) return { node }
        }
        if (byHostname.length > 1) {
            return {
                reason: 'ambiguous-node',
                detail: `${String(byHostname.length)} swarm nodes have hostname ${server.name}.`,
            }
        }
    }

    return {
        reason: address === '' ? 'missing-address' : 'no-matching-node',
        detail:
            address === ''
                ? `Cloud server ${server.name} has no IPv4 address and no node carries its id label.`
                : `No swarm node advertises ${address} or has hostname ${server.name}.`,
    }
}

/**
 * Compute the region patches for a set of cloud servers and swarm nodes.
 * Pure: no engine call, no clock, no state.
 */
export function planRegionLabels(input: {
    readonly nodes: readonly DockerodeNodeSummary[]
    readonly servers: readonly RegionLabelServer[]
}): RegionLabelPlan {
    const patches: RegionLabelPatch[] = []
    const skipped: RegionLabelSkip[] = []
    const conflicts: RegionLabelConflict[] = []

    for (const server of input.servers) {
        if (
            server.status === 'destroyed' ||
            (server.destroyedAt !== null && server.destroyedAt !== undefined)
        ) {
            continue
        }
        const region = server.region.trim()
        if (region === '') {
            skipped.push({
                serverId: server.id,
                nodeId: null,
                reason: 'missing-region',
                detail: `Cloud server ${server.name} has no region; nothing is inferred.`,
            })
            continue
        }

        const match = nodeForServer(server, input.nodes)
        if ('reason' in match) {
            skipped.push({
                serverId: server.id,
                nodeId: null,
                reason: match.reason,
                detail: match.detail,
            })
            continue
        }

        const currentRegion = regionOf(match.node)
        if (currentRegion === region) continue
        const nodeId = match.node.ID
        if (currentRegion !== '') {
            conflicts.push({
                serverId: server.id,
                nodeId,
                region,
                currentRegion,
                reason: `Node ${match.node.Description.Hostname || nodeId} already has region '${currentRegion}'; the cloud server is in '${region}'. Operator-set labels are never overwritten.`,
            })
            continue
        }
        patches.push({ nodeId, region, currentRegion })
    }

    return { patches, skipped, conflicts }
}
