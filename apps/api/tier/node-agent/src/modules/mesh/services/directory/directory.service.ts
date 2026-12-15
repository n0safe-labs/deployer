import { Context, Effect } from 'effect'

import { apiServicePort } from '@deployer/env'

import { MeshNoReplica, MeshNotAuthorized } from '../../mesh.errors'
import { MeshDirectoryRepository } from '../../repositories/directory.repository'
import { resolveReplica } from '../../rules/resolve-replica/resolve-replica'

import { MeshClock } from '../mesh-clock.service'
import { NodeAgents } from '../node-agents/node-agents.service'
import { NodeIdentity } from '../node-identity.service'
import { AdvertisedAddress } from '../roster-gossip/roster-gossip.service'

import type { ReplicaRecord, Resolution } from '../../rules/replica-record'

/** What a replica announces. The agent adds the node, the generation and the expiry. */
export type ReplicaRegistration = {
    readonly service: string
    readonly replicaId: string
    readonly address: string
    readonly load: number
    readonly keys: readonly string[]
    readonly ttlMs: number
}

export type ReplicaQuery = {
    readonly service: string
    readonly key?: string
    /** Replicas the caller already tried; never returned. */
    readonly exclude?: readonly string[]
    /** Serve only from this agent's node. */
    readonly localOnly?: boolean
}

const REPLICA_PROTOCOLS = new Set(['ws:', 'wss:', 'http:', 'https:'])
const NODE_AGENT_PORT = apiServicePort('node-agent')

/** The host:port an address dials, ignoring scheme and path; null when the address is not a parseable endpoint. */
export function replicaEndpointKey(address: string): string | null {
    if (address.includes('\0') || /\s/.test(address)) return null
    try {
        const url = new URL(address)
        if (!REPLICA_PROTOCOLS.has(url.protocol)) return null
        if (url.hostname === '' || url.username !== '' || url.password !== '') {
            return null
        }
        const port =
            url.port !== ''
                ? url.port
                : url.protocol === 'wss:' || url.protocol === 'https:'
                  ? '443'
                  : '80'
        return `${url.hostname.toLowerCase()}:${port}`
    } catch {
        return null
    }
}

function replicaAddressViolation(address: string): string | null {
    if (address.includes('\0') || /\s/.test(address)) {
        return 'the replica address contains whitespace or a NUL byte'
    }
    let url: URL
    try {
        url = new URL(address)
    } catch {
        return 'the replica address is not a valid URL'
    }
    if (!REPLICA_PROTOCOLS.has(url.protocol)) {
        return 'the replica address must be a ws(s) or http(s) URL'
    }
    if (url.hostname === '') return 'the replica address has no host'
    if (url.username !== '' || url.password !== '') {
        return 'the replica address must not carry credentials'
    }
    const path = url.pathname.toLowerCase()
    if (
        path.includes('/run/deployer') ||
        path.includes('.sock') ||
        path.includes('deployer-node') ||
        path.includes('deployer-runtime')
    ) {
        return 'the replica address cannot point at an agent door or runtime socket'
    }
    const port = url.port !== '' ? url.port : null
    if (port === String(NODE_AGENT_PORT)) {
        return 'the replica address cannot use the node-agent peer-door port'
    }
    return null
}

/** Whether an address targets the local agent peer door or a known peer agent. */
export function replicaAddressTargetsAgent(
    address: string,
    knownAgentAddresses: readonly string[]
): boolean {
    const key = replicaEndpointKey(address)
    if (key === null) return false
    return knownAgentAddresses.some(
        (known) => replicaEndpointKey(known) === key
    )
}

export type MeshDirectoryShape = {
    readonly register: (
        registration: ReplicaRegistration
    ) => Effect.Effect<
        ReplicaRecord,
        MeshNotAuthorized,
        | MeshDirectoryRepository
        | NodeIdentity
        | MeshClock
        | NodeAgents
        | AdvertisedAddress
    >
    readonly unregister: (
        replicaId: string
    ) => Effect.Effect<
        boolean,
        never,
        MeshDirectoryRepository | NodeIdentity | MeshClock
    >
    readonly get: (
        replicaId: string
    ) => Effect.Effect<
        ReplicaRecord | undefined,
        never,
        MeshDirectoryRepository | MeshClock
    >
    readonly snapshot: () => Effect.Effect<
        readonly ReplicaRecord[],
        never,
        MeshDirectoryRepository | MeshClock
    >
    /**
     * Takes in the replicas another agent knows of. Replicas of this node are never taken from gossip: they register
     * here, so this agent is their authority and a peer's stale copy cannot overwrite them. Returns how many changed.
     */
    readonly merge: (
        records: readonly ReplicaRecord[]
    ) => Effect.Effect<
        number,
        never,
        MeshDirectoryRepository | NodeIdentity | MeshClock
    >
    readonly resolve: (
        query: ReplicaQuery
    ) => Effect.Effect<
        Resolution,
        MeshNoReplica,
        MeshDirectoryRepository | NodeIdentity | MeshClock
    >
}

/**
 * The agent's view of every replica of every service.
 *
 * A registration is stamped here, not trusted: the node is this agent's own, the generation grows with every refresh
 * of the same replica, and the expiry comes from the agent's clock, so a replica can neither claim another node nor
 * outlive its own heartbeat.
 */
export class MeshDirectory extends Context.Service<
    MeshDirectory,
    MeshDirectoryShape
>()('node-agent/MeshDirectory') {
    static readonly live = class MeshDirectoryImpl implements MeshDirectoryShape {
        register(registration: ReplicaRegistration) {
            return Effect.gen(function* () {
                const repository = yield* MeshDirectoryRepository
                const { nodeId } = yield* NodeIdentity
                const clock = yield* MeshClock
                const agents = yield* NodeAgents
                const advertised = yield* AdvertisedAddress

                const now = clock.now()
                const addressViolation = replicaAddressViolation(
                    registration.address
                )
                if (addressViolation !== null) {
                    return yield* new MeshNotAuthorized({
                        action: 'register replica',
                        subject: registration.replicaId,
                        reason: addressViolation,
                    })
                }
                const knownAgentAddresses = [
                    advertised.address,
                    ...(yield* agents.known()).map((agent) => agent.address),
                ]
                if (
                    replicaAddressTargetsAgent(
                        registration.address,
                        knownAgentAddresses
                    )
                ) {
                    return yield* new MeshNotAuthorized({
                        action: 'register replica',
                        subject: registration.replicaId,
                        reason: 'a replica address cannot target the agent peer door',
                    })
                }

                const current = yield* repository.get(
                    registration.replicaId,
                    now
                )
                if (current !== undefined && current.nodeId !== nodeId) {
                    return yield* new MeshNotAuthorized({
                        action: 'register replica',
                        subject: registration.replicaId,
                        reason: `replica ${registration.replicaId} is owned by node ${current.nodeId}`,
                    })
                }
                const record: ReplicaRecord = {
                    service: registration.service,
                    replicaId: registration.replicaId,
                    nodeId,
                    address: registration.address,
                    load: registration.load,
                    keys: registration.keys,
                    generation: (current?.generation ?? 0) + 1,
                    expiresAt: now + registration.ttlMs,
                }
                yield* repository.upsert(record)
                return record
            })
        }

        unregister(replicaId: string) {
            return Effect.gen(function* () {
                const repository = yield* MeshDirectoryRepository
                const { nodeId } = yield* NodeIdentity
                const clock = yield* MeshClock
                const current = yield* repository.get(replicaId, clock.now())
                if (current === undefined || current.nodeId !== nodeId) {
                    return false
                }
                return yield* repository.remove(replicaId)
            })
        }

        get(replicaId: string) {
            return Effect.gen(function* () {
                const repository = yield* MeshDirectoryRepository
                const clock = yield* MeshClock
                return yield* repository.get(replicaId, clock.now())
            })
        }

        snapshot() {
            return Effect.gen(function* () {
                const repository = yield* MeshDirectoryRepository
                const clock = yield* MeshClock
                return yield* repository.snapshot(clock.now())
            })
        }

        merge(records: readonly ReplicaRecord[]) {
            return Effect.gen(function* () {
                const repository = yield* MeshDirectoryRepository
                const { nodeId } = yield* NodeIdentity
                const clock = yield* MeshClock

                const now = clock.now()
                let changed = 0
                for (const record of records) {
                    if (
                        record.nodeId !== nodeId &&
                        record.expiresAt > now &&
                        (yield* repository.upsert(record))
                    ) {
                        changed += 1
                    }
                }
                return changed
            })
        }

        resolve(query: ReplicaQuery) {
            return Effect.gen(function* () {
                const repository = yield* MeshDirectoryRepository
                const { nodeId } = yield* NodeIdentity
                const clock = yield* MeshClock

                const now = clock.now()
                const records = yield* repository.snapshot(now)
                const resolution = resolveReplica(records, {
                    ...query,
                    localNode: nodeId,
                    now,
                })
                if (!resolution) {
                    return yield* new MeshNoReplica({ service: query.service })
                }
                return resolution
            })
        }
    }
}
