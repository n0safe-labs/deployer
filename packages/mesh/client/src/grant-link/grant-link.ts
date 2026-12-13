import {
    type MeshDirectGrant,
    readDirectGrant,
} from '@deployer/node-agent-contracts'

import { inSwarmCidr } from '../swarm-cidr/swarm-cidr'

import type { ClientContext, ClientLink, ClientOptions } from '@orpc/client'

/** A replica the caller will not dial, and why. The reason travels with the error so a caller can report it unchanged. */
export class ReplicaDialRefused extends Error {
    readonly code = 'MESH_REPLICA_REFUSED'
    constructor(
        readonly replicaId: string,
        readonly reason: string
    ) {
        super(`Refused to dial replica ${replicaId}: ${reason}`)
    }
}

export type GrantLinkOptions<C extends ClientContext> = {
    /** The link to the local node-agent: every call goes here first. */
    readonly agent: ClientLink<C>
    /** Builds the pooled link to the replica a grant names. Called once per grant, and again when that grant expires. */
    readonly direct: (grant: MeshDirectGrant) => ClientLink<C>
    readonly now?: () => number
    /** Direct links followed per call before giving up. A grant that keeps failing must not loop. */
    readonly maxFollows?: number
    /**
     * A grant's address is dialled only when its host is inside this prefix. Omitted means no policy: a generic link does
     * not own the swarm's topology, and `serviceLink` supplies the swarm's prefix.
     */
    readonly swarmCidr?: string
    /** How long a refused replica stays in the negative cache. */
    readonly refusalTtlMs?: number
}

const codeOf = (error: unknown): string | undefined =>
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
        ? error.code
        : undefined

/** A direct link that was refused or died: the lease is no good, ask the agent again. A real answer from the replica is not this. */
const isLeaseFailure = (error: unknown): boolean => {
    const code = codeOf(error)
    return code === undefined || code === 'UNAUTHORIZED' || code === 'FORBIDDEN'
}

/**
 * The caller's interceptor for `MESH_DIRECT`, as a link.
 *
 * The agent answers with a grant when it will not relay a call (a stream, a big payload, a hot resource, or its own
 * load). This link catches it, opens or reuses a pooled link to the named replica, and replays the call there. A grant
 * that was refused or whose link died is dropped and the agent is asked again, which brokers or re-grants; it follows
 * at most `maxFollows` times, so a failing replica fails the call instead of looping.
 *
 * It is the only thing a caller does about the mesh. A `MESH_REDIRECT` never reaches it: the agent answers that itself.
 *
 * An address comes from gossip, so with `swarmCidr` it is dialled only inside the swarm's prefix, and a replica that was
 * refused or whose link died sits in a negative cache for a while, carrying the reason, so the next call fails fast
 * instead of paying the same timeout again.
 */
export function grantFollowingLink<C extends ClientContext>(
    options: GrantLinkOptions<C>
): ClientLink<C> {
    const now = options.now ?? (() => Date.now())
    const maxFollows = options.maxFollows ?? 2
    /** Refused replicas, with the reason they were refused and when that stops being true. */
    const refusals = new Map<string, { until: number; reason: string }>()
    const links = new Map<
        string,
        { grant: MeshDirectGrant; link: ClientLink<C> }
    >()

    const linkFor = (
        grant: MeshDirectGrant,
        attempted: boolean
    ): ClientLink<C> => {
        const refusal = refusals.get(grant.replicaId)
        if (refusal !== undefined) {
            if (refusal.until > now()) {
                if (!attempted) {
                    throw new ReplicaDialRefused(
                        grant.replicaId,
                        refusal.reason
                    )
                }
            } else {
                refusals.delete(grant.replicaId)
            }
        }
        if (
            options.swarmCidr !== undefined &&
            !inSwarmCidr(grant.address, options.swarmCidr)
        ) {
            const reason = 'address-outside-swarm-cidr'
            refusals.set(grant.replicaId, {
                until: now() + (options.refusalTtlMs ?? 30_000),
                reason,
            })
            throw new ReplicaDialRefused(grant.replicaId, reason)
        }
        const cached = links.get(grant.replicaId)
        if (
            cached?.grant.token === grant.token &&
            cached.grant.expiresAt > now()
        ) {
            return cached.link
        }
        const link = options.direct(grant)
        links.set(grant.replicaId, { grant, link })
        return link
    }

    return {
        async call(
            path: string[],
            input: unknown,
            callOptions: ClientOptions<C>
        ) {
            /** Replicas this call already dialled: a retry within the same call is not a cached refusal. */
            const attempted = new Set<string>()
            for (let follow = 0; ; follow += 1) {
                let grant: MeshDirectGrant | undefined
                try {
                    return await options.agent.call(path, input, callOptions)
                } catch (error) {
                    grant = readDirectGrant(error)
                    if (!grant || follow >= maxFollows) {
                        throw error
                    }
                }

                const retried = attempted.has(grant.replicaId)
                attempted.add(grant.replicaId)
                try {
                    return await linkFor(grant, retried).call(
                        path,
                        input,
                        callOptions
                    )
                } catch (error) {
                    // A refusal is a decision, not a lease failure: asking the agent again cannot change the address.
                    if (error instanceof ReplicaDialRefused) {
                        throw error
                    }
                    // A transport failure (no code) says the address is dead, not that the grant was refused: remember it,
                    // so the next call fails fast with the reason instead of paying the connect timeout again.
                    if (codeOf(error) === undefined) {
                        refusals.set(grant.replicaId, {
                            until: now() + (options.refusalTtlMs ?? 30_000),
                            reason: 'link-failed',
                        })
                        links.delete(grant.replicaId)
                    }
                    if (!isLeaseFailure(error) || follow + 1 >= maxFollows) {
                        throw error
                    }
                    links.delete(grant.replicaId)
                }
            }
        },
    }
}
