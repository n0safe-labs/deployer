import type { Effect, Stream } from 'effect'

import type { RuntimeReplicaFanoutTransportError } from './runtime-replica-fanout.errors'

export const RUNTIME_REPLICA_FANOUT_CHANNEL = 'deployer_replica_runtime'
export const RUNTIME_REPLICA_CACHE_CHANNEL = 'deployer_replica_cache'

export type RuntimeReplicaFanoutEnvelope = {
    readonly channel: string
    readonly eventId: string
    readonly sequence: number
    readonly originReplica: string
    readonly payload: unknown
    readonly emittedAt: string
}

/**
 * Injected shared fan-out bus, matching the fleet `ReplicaFanoutTransport`
 * publish/subscribe shape so the runtime can mount the shared transport
 * without importing the fleet app.
 */
export type RuntimeReplicaFanoutBusPort = {
    readonly publish: (
        channel: string,
        envelope: RuntimeReplicaFanoutEnvelope
    ) => Effect.Effect<void, RuntimeReplicaFanoutTransportError>
    readonly subscribe: (
        channel: string
    ) => Stream.Stream<
        RuntimeReplicaFanoutEnvelope,
        RuntimeReplicaFanoutTransportError
    >
}

export type RuntimeReplicaEvent = {
    readonly streamKey: string
    readonly eventId: string
    readonly sequence: number
    readonly originReplica: string
    readonly payload: unknown
    readonly emittedAt: string
}

export type RuntimeReplicaFanoutServiceShape = {
    readonly replicaId: string
    readonly publish: (input: {
        readonly streamKey: string
        readonly payload: unknown
        readonly eventId?: string
    }) => Effect.Effect<RuntimeReplicaEvent, RuntimeReplicaFanoutTransportError>
    readonly subscribe: (input: {
        readonly streamKey: string
        readonly afterSequence?: number
    }) => Stream.Stream<RuntimeReplicaEvent, RuntimeReplicaFanoutTransportError>
    readonly subscriberCount: (streamKey?: string) => number
}
