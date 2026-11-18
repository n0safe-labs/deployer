import type { AuthAuditEventRow } from '@deployer/identity-contracts'

/**
 * Who an audit row names (WEB-119).
 *
 * The contract only has `actorId`: it does not say whether the actor is a
 * user, a system source, or a mesh member, and there is no roster/member
 * lookup on the audit read. The classification therefore comes from
 * conventions the platform already uses (`Actor.user` ids are UUIDs,
 * `Actor.system` ids are sources such as `github-push`, node agents are
 * `node-<uuid>`), plus explicit facts in `detail` when a producer records
 * them.
 */
export type AuditActorKind = 'user' | 'mesh-member' | 'system' | 'none'

export interface AuditActor {
    readonly kind: AuditActorKind
    /** The recorded `actorId`; null when the event had no authenticated actor. */
    readonly id: string | null
    /** The mesh member's platform node id, when the row names one. */
    readonly nodeId: string | null
}

export const AUDIT_ACTOR_LABELS: Record<AuditActorKind, string> = {
    user: 'user',
    'mesh-member': 'mesh member',
    system: 'system',
    none: 'no actor',
}

/** System actors are named components (`Actor.system(source)`), not people. */
const SYSTEM_ACTOR_IDS = new Set([
    'fleet-secrets',
    'github-push',
    'mesh',
    'mesh-peer',
    'schedule',
    'scheduler',
    'system',
    'systeminformation',
])

const NODE_MEMBER_ID = /^(node|member)-/i
const NODE_ID = /^node-/i
const UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const text = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value : null

/**
 * The actor as prose: a person is a short id, a named component is its own
 * name, and an unauthenticated event says so. The full id stays in the table.
 */
export function auditActorLabel(actor: AuditActor): string {
    if (actor.kind === 'none' || actor.id === null)
        return 'An unauthenticated caller'
    const short = actor.id.length > 12 ? `${actor.id.slice(0, 8)}…` : actor.id
    if (actor.kind === 'user') return `User ${short}`
    if (actor.kind === 'mesh-member') return `Mesh member ${short}`
    return actor.id
}

export function auditActor(
    row: Pick<AuthAuditEventRow, 'actorId' | 'detail'>
): AuditActor {
    const id = text(row.actorId)
    const detail = row.detail
    const explicit = text(detail.actorKind) ?? text(detail.actorType)
    const namedNode = text(detail.nodeId) ?? text(detail.node)
    const memberHint = text(detail.memberId)
    const nodeId = namedNode ?? (id !== null && NODE_ID.test(id) ? id : null)

    if (id === null) return { kind: 'none', id: null, nodeId: null }
    if (
        explicit === 'mesh-member' ||
        explicit === 'system' ||
        explicit === 'user'
    ) {
        return {
            kind: explicit,
            id,
            nodeId: explicit === 'mesh-member' ? nodeId : null,
        }
    }
    if (nodeId !== null || memberHint !== null || NODE_MEMBER_ID.test(id)) {
        return { kind: 'mesh-member', id, nodeId }
    }
    if (SYSTEM_ACTOR_IDS.has(id)) return { kind: 'system', id, nodeId: null }
    if (UUID.test(id)) return { kind: 'user', id, nodeId: null }
    // A non-UUID, non-node id is a named system component, as `Actor.system` builds.
    return { kind: 'system', id, nodeId: null }
}
