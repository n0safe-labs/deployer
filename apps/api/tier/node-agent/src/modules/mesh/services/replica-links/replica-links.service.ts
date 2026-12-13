import { Context } from 'effect'

import {
    type PooledConnection,
    type PooledLink,
    SWARM_CIDR,
    inSwarmCidr,
    pooledLink,
} from '@deployer/mesh-client'

import type { ReplicaRecord } from '../../rules/replica-record'
import type { ClientContext, ClientLink } from '@orpc/client'

/** Why a replica is not dialled. Travels with the error so a broker, a metric or an operator can say which it was. */
export type ReplicaDialBlockReason =
    'address-outside-swarm-cidr' | 'link-failed'

/** A replica this agent will not dial, and why. The replica's address came from gossip: it is data, not an instruction. */
export class ReplicaDialBlocked extends Error {
    readonly code = 'MESH_REPLICA_BLOCKED'
    constructor(
        readonly replicaId: string,
        readonly reason: ReplicaDialBlockReason
    ) {
        super(`Refused to dial replica ${replicaId}: ${reason}`)
    }
}

export type ReplicaLinksShape = {
    /** The persistent, pooled RPC link to one replica. The same link answers every call to that replica. */
    readonly linkTo: (replica: ReplicaRecord) => ClientLink<ClientContext>
    /** Closes the links nobody has used for a while. Run it on a timer. */
    readonly evictIdle: () => Promise<number>
}

export type ReplicaLinksOptions = {
    /** The prefix a replica's address must be in before it is dialled. */
    readonly swarmCidr?: string
    /** How long a blocked replica stays blocked. */
    readonly blockedMs?: number
    readonly now?: () => number
}

const POOL = { maxConnections: 2, multiplex: 64, idleMs: 30_000 } as const
const DEFAULT_BLOCKED_MS = 30_000

/** A link that answers every call with the reason the replica is not dialled, so the failure keeps its cause. */
const refused = (
    replicaId: string,
    reason: ReplicaDialBlockReason
): ClientLink<ClientContext> => ({
    call: () => Promise.reject(new ReplicaDialBlocked(replicaId, reason)),
})

/**
 * Links to replicas over a given way of connecting, one pool per replica, so a test connects over memory.
 *
 * A replica's address is gossiped, so it is checked against the swarm's overlay prefix before anything is dialled: an
 * address outside it (loopback, a LAN host, the metadata service) is refused and remembered, with the reason, for
 * `blockedMs`. A replica whose link then fails to open is remembered the same way, so the next call fails fast instead
 * of paying the connect timeout again; a successful open, or an address that changed, clears the entry.
 */
export function replicaLinksOver(
    connect: (
        replica: ReplicaRecord
    ) =>
        | PooledConnection<ClientContext>
        | Promise<PooledConnection<ClientContext>>,
    options: ReplicaLinksOptions = {}
): ReplicaLinksShape {
    const swarmCidr = options.swarmCidr ?? SWARM_CIDR
    const blockedMs = options.blockedMs ?? DEFAULT_BLOCKED_MS
    const now = options.now ?? (() => Date.now())
    const links = new Map<
        string,
        { address: string; link: PooledLink<ClientContext> }
    >()
    const blocked = new Map<
        string,
        { until: number; reason: ReplicaDialBlockReason }
    >()

    const block = (replicaId: string, reason: ReplicaDialBlockReason) => {
        blocked.set(replicaId, { until: now() + blockedMs, reason })
    }

    const refusal = (
        replica: ReplicaRecord
    ): ClientLink<ClientContext> | null => {
        const entry = blocked.get(replica.replicaId)
        if (entry === undefined) return null
        if (entry.until > now()) {
            return refused(replica.replicaId, entry.reason)
        }
        blocked.delete(replica.replicaId)
        return null
    }

    return {
        linkTo(replica) {
            const known = links.get(replica.replicaId)
            if (known?.address === replica.address) {
                return refusal(replica) ?? known.link
            }
            // A replica that came back on another address gets a new pool; the old one is closed by `evictIdle`. What
            // was true of the old address says nothing about the new one.
            void known?.link.closeAll()
            links.delete(replica.replicaId)
            if (known !== undefined) blocked.delete(replica.replicaId)

            const cached = refusal(replica)
            if (cached !== null) return cached
            if (!inSwarmCidr(replica.address, swarmCidr)) {
                const reason = 'address-outside-swarm-cidr'
                block(replica.replicaId, reason)
                return refused(replica.replicaId, reason)
            }

            const link = pooledLink<ClientContext>({
                target: replica.replicaId,
                ...POOL,
                open: async () => {
                    try {
                        const connection = await connect(replica)
                        blocked.delete(replica.replicaId)
                        return connection
                    } catch (error) {
                        block(replica.replicaId, 'link-failed')
                        throw error
                    }
                },
            })
            links.set(replica.replicaId, { address: replica.address, link })
            return link
        },
        async evictIdle() {
            let closed = 0
            for (const [id, entry] of links) {
                closed += await entry.link.evictIdle()
                if (entry.link.size() === 0) {
                    links.delete(id)
                }
            }
            return closed
        },
    }
}

export class ReplicaLinks extends Context.Service<
    ReplicaLinks,
    ReplicaLinksShape
>()('node-agent/ReplicaLinks') {}
