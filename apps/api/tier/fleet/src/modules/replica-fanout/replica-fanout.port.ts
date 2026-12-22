import type { Effect, Stream } from 'effect'

import type {
    ReplicaFanoutPublishFailed,
    ReplicaFanoutUnavailable,
} from './replica-fanout.errors'

/** Channel names owned by the replica fan-out transports. */
export const REPLICA_FANOUT_CHANNELS = {
    events: 'deployer_replica_events',
    sse: 'deployer_replica_sse',
    runtime: 'deployer_replica_runtime',
    cache: 'deployer_replica_cache',
} as const

export type ReplicaFanoutChannelName =
    (typeof REPLICA_FANOUT_CHANNELS)[keyof typeof REPLICA_FANOUT_CHANNELS]

export type ReplicaFanoutChannel = ReplicaFanoutChannelName | string

/** The wire envelope every replica transport carries. */
export type ReplicaFanoutEnvelope = {
    readonly channel: string
    readonly eventId: string
    readonly sequence: number
    readonly originReplica: string
    readonly payload: unknown
    readonly emittedAt: string
}

export type ReplicaFanoutTransportError =
    ReplicaFanoutPublishFailed | ReplicaFanoutUnavailable

/**
 * Transport abstraction for cross-replica fan-out.
 *
 * Delivery is at-most-once per replica: a replica that is not subscribed when a
 * notification fires misses it. Durable state/replay belongs to the caller.
 */
export type ReplicaFanoutTransport = {
    readonly publish: (
        channel: string,
        envelope: ReplicaFanoutEnvelope
    ) => Effect.Effect<void, ReplicaFanoutTransportError>
    readonly subscribe: (
        channel: string
    ) => Stream.Stream<ReplicaFanoutEnvelope, ReplicaFanoutTransportError>
}

/** Minimal Redis pub/sub surface the Redis transport needs (no ioredis dependency here). */
export type RedisFanoutClient = {
    readonly publish: (channel: string, message: string) => Promise<unknown>
    readonly subscribe: (
        channel: string,
        onMessage: (message: string) => void
    ) => Promise<() => void | Promise<void>>
}

/**
 * The fan-out bus a cache/consumer depends on. Implemented by
 * `ReplicaFanoutService`; a fake with the same shape is enough in specs.
 */
export type ReplicaFanoutBus = {
    readonly replicaId: string
    readonly publish: (input: {
        readonly channel: string
        readonly payload: unknown
        readonly eventId?: string
    }) => Effect.Effect<ReplicaFanoutEnvelope, ReplicaFanoutTransportError>
    readonly subscribe: (
        channel: string
    ) => Stream.Stream<ReplicaFanoutEnvelope, ReplicaFanoutTransportError>
}
