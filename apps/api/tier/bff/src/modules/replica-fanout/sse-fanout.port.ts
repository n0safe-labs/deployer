import type {
    SseFanoutPublishFailed,
    SseFanoutReplayMissed,
    SseFanoutUnavailable,
} from './sse-fanout.errors'
import type { Effect, Stream } from 'effect'


/** The shared SSE fan-out channel. */
export const SSE_FANOUT_CHANNEL = 'deployer_replica_sse'

/** The envelope shape shared with `ReplicaFanoutTransport` (fleet). */
export type SseFanoutEnvelope = {
    readonly channel: string
    readonly eventId: string
    readonly sequence: number
    readonly originReplica: string
    readonly payload: unknown
    readonly emittedAt: string
}

export type SseFanoutTransportError =
    SseFanoutPublishFailed | SseFanoutUnavailable

/**
 * Injected shared fan-out port. It matches the shape of the fleet
 * `ReplicaFanoutTransport` (and the service wrappers around it) so the BFF can
 * mount the fleet fan-out without importing the fleet app.
 */
export type SseFanoutBusPort = {
    readonly publish: (
        channel: string,
        envelope: SseFanoutEnvelope
    ) => Effect.Effect<void, SseFanoutTransportError>
    readonly subscribe: (
        channel: string
    ) => Stream.Stream<SseFanoutEnvelope, SseFanoutTransportError>
}

export type SseFanoutPayload = {
    readonly event: string
    readonly data: unknown
}

/** One deliverable SSE message after fan-out (local or peer origin). */
export type SseFanoutMessage = {
    readonly channel: string
    readonly eventId: string
    readonly sequence: number
    readonly originReplica: string
    readonly event: string
    readonly data: unknown
    readonly emittedAt: string
}

export type SseFanoutSubscriptionInput = {
    readonly channel?: string
    readonly lastEventId?: string | null
}

export type SseFanoutServiceShape = {
    readonly replicaId: string
    readonly publish: (input: {
        readonly channel?: string
        readonly event: string
        readonly data: unknown
    }) => Effect.Effect<SseFanoutMessage, SseFanoutTransportError>
    readonly subscribe: (
        input?: SseFanoutSubscriptionInput
    ) => Stream.Stream<
        SseFanoutMessage,
        SseFanoutTransportError | SseFanoutReplayMissed
    >
    readonly subscriberCount: (channel?: string) => number
    readonly latestCursor: (channel?: string) => string | null
}
