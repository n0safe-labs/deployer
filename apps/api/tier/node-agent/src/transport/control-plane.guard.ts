/**
 * The agent's control-plane procedure groups. A service (or any non-admin door) must never relay a call into these
 * groups: the agent's own relay uses its swarm credential, so a relayed control-plane path would let a service reach
 * `roster.credential`, `node.state`, `node.settings`, `directory.register`, another `relay.call`, or `access.verify`
 * with the agent's authority instead of its own.
 */
export const CONTROL_PLANE_GROUPS: ReadonlySet<string> = new Set([
    'access',
    'directory',
    'node',
    'relay',
    'roster',
])

/** Legitimate unprefixed nested router that the runtime service answers over the mesh (`mesh.node.*`). */
const RUNTIME_MESH_NODE_GROUPS: ReadonlySet<string> = new Set([
    'containers',
    'events',
    'images',
    'runtime',
])

const CONTRACT_ID = /^[0-9a-f]{8}$/

/**
 * The first control-plane group a relay path reaches, or null when the path is safe for a non-admin door.
 *
 * Production service links prefix the path with the target contract's 8-hex id, so the group is the segment after
 * that optional prefix. A nested `['mesh', 'node', ...]` path is the runtime service's node router and stays allowed;
 * every other control-plane group — at the first position or nested deeper — is refused. The relay's own
 * `['relay', 'call']` hop is therefore refused too, which breaks recursive relay chains.
 */
export function relayPathControlPlaneViolation(
    path: readonly string[]
): string | null {
    const segments = path.map((segment) =>
        typeof segment === 'string' ? segment.trim().toLowerCase() : ''
    )
    const start = CONTRACT_ID.test(segments[0] ?? '') ? 1 : 0
    const group = segments[start]
    if (group === undefined) return null
    if (
        group === 'mesh' &&
        segments[start + 1] === 'node' &&
        RUNTIME_MESH_NODE_GROUPS.has(segments[start + 2] ?? '')
    ) {
        return null
    }
    if (CONTROL_PLANE_GROUPS.has(group)) return group
    for (let index = start + 1; index < segments.length; index += 1) {
        const segment = segments[index] ?? ''
        const nested = segment.split('.')
        for (const part of nested) {
            if (CONTROL_PLANE_GROUPS.has(part)) return part
        }
    }
    return null
}

/** Whether a relay call may use the non-admin path: only an explicit admin-door context skips the guard. */
export function isAdminRelayDoor(context: unknown): boolean {
    return (context as { readonly door?: unknown }).door === 'admin'
}
