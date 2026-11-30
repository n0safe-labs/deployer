/**
 * One roster, three memberships. A node belongs to the WireGuard mesh, the
 * Swarm and the platform registry, and each plane can fail alone. Rows are
 * joined on the platform node id, with the engine's swarm id and the member's
 * name as evidence when a plane omits it.
 */

export interface MembershipRegistry {
    nodeId: string
    displayName: string | null
    status: string
    lastSeenAt: string | null
    swarmNodeId?: string | null
}

export interface MembershipSwarm {
    nodeId: string
    hostname: string
    swarmRole: 'manager' | 'worker' | 'none'
    availability: 'active' | 'pause' | 'drain'
    isMaster: boolean
    state?: 'active' | 'down'
    lastHeartbeatAt?: string | null
}

export interface MembershipMesh {
    memberId: string
    name: string
    kind: 'node' | 'operator'
    address: string
    state: 'active' | 'left'
    self: boolean
    labels: Readonly<Record<string, string>>
    link: {
        path: 'self' | 'direct' | 'trying' | 'relay' | 'passive'
        endpoint: string | null
        latestHandshakeAt: string | null
    }
}

export interface MembershipRow {
    key: string
    label: string
    registry: MembershipRegistry | null
    swarm: MembershipSwarm | null
    mesh: MembershipMesh | null
    /** The three planes do not all know this member. */
    mismatch: boolean
}

const PLATFORM_ID_LABEL = 'deployer.node-id'

export type RegistryStatus = 'active' | 'suspect' | 'draining' | 'revoked'

/** The registry enum, narrowed from wire data; an unknown value returns null. */
export function registryStatus(value: string): RegistryStatus | null {
    return value === 'active' ||
        value === 'suspect' ||
        value === 'draining' ||
        value === 'revoked'
        ? value
        : null
}

export function membershipRows(input: {
    registry: readonly MembershipRegistry[]
    swarm: readonly MembershipSwarm[]
    mesh: readonly MembershipMesh[]
}): MembershipRow[] {
    const bySwarmId = new Map(input.swarm.map((node) => [node.nodeId, node]))
    const byHostname = new Map(
        input.swarm.map((node) => [node.hostname.toLowerCase(), node])
    )
    const byName = new Map(
        input.mesh.map((member) => [member.name.toLowerCase(), member])
    )
    const meshByPlatformId = new Map<string, MembershipMesh>()
    for (const member of input.mesh) {
        const platformId = member.labels[PLATFORM_ID_LABEL]
        if (platformId) meshByPlatformId.set(platformId, member)
    }

    const used = new Set<MembershipMesh>()
    const rows: MembershipRow[] = input.registry.map((row) => {
        const swarm = row.swarmNodeId
            ? (bySwarmId.get(row.swarmNodeId) ?? null)
            : null
        const meshByLabel = meshByPlatformId.get(row.nodeId)
        const meshByName = row.displayName
            ? byName.get(row.displayName.toLowerCase())
            : undefined
        const meshBySwarm = swarm
            ? byName.get(swarm.hostname.toLowerCase())
            : undefined
        const mesh = meshByLabel ?? meshByName ?? meshBySwarm ?? null
        if (mesh) used.add(mesh)
        return finish({
            key: row.nodeId,
            label:
                row.displayName === null || row.displayName === ''
                    ? row.nodeId.slice(0, 8)
                    : row.displayName,
            registry: row,
            swarm,
            mesh,
        })
    })

    const registryIds = new Set(input.registry.map((row) => row.nodeId))
    for (const node of input.swarm) {
        if (
            input.registry.some((row) => row.swarmNodeId === node.nodeId) ||
            registryIds.has(node.nodeId)
        )
            continue
        const mesh = byName.get(node.hostname.toLowerCase()) ?? null
        if (mesh) used.add(mesh)
        rows.push(
            finish({
                key: node.nodeId,
                label: node.hostname || node.nodeId.slice(0, 8),
                registry: null,
                swarm: node,
                mesh,
            })
        )
    }

    for (const member of input.mesh) {
        if (used.has(member)) continue
        rows.push(
            finish({
                key: member.memberId,
                label: member.name || member.memberId.slice(0, 8),
                registry: null,
                swarm: byHostname.get(member.name.toLowerCase()) ?? null,
                mesh: member,
            })
        )
    }

    return rows.sort((a, b) => {
        const roleRank = (row: MembershipRow) =>
            row.swarm?.isMaster ? 0 : row.swarm?.swarmRole === 'manager' ? 1 : 2
        return roleRank(a) - roleRank(b) || a.label.localeCompare(b.label)
    })
}

function finish(row: Omit<MembershipRow, 'mismatch'>): MembershipRow {
    return {
        ...row,
        mismatch: row.registry === null || row.swarm === null || row.mesh === null,
    }
}

/** The roster filtered for `&plane=mismatch`, or the whole roster. */
export function visibleMembershipRows(
    rows: readonly MembershipRow[],
    plane: string
): readonly MembershipRow[] {
    return plane === 'mismatch' ? rows.filter((row) => row.mismatch) : rows
}
