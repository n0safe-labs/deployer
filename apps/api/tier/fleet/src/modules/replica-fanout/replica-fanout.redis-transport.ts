import { Effect, Queue, Stream } from 'effect'

import {
    ReplicaFanoutPublishFailed,
    ReplicaFanoutUnavailable,
} from './replica-fanout.errors'

import type {
    ReplicaFanoutEnvelope,
    ReplicaFanoutTransport,
    ReplicaFanoutTransportError,
    RedisFanoutClient,
} from './replica-fanout.port'

const REDIS_MANUAL_PATH =
    'Set DEPLOYER_SSE_FANOUT=postgres to use the platform database instead, or configure REDIS_URL with a reachable Redis and rebuild the tier.'

function reasonOf(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause)
}

/**
 * Shared fan-out over a Redis pub/sub client.
 *
 * The minimal `RedisFanoutClient` port keeps this module free of a concrete
 * Redis dependency. When no client is configured, publish and subscribe fail
 * with a typed `ReplicaFanoutUnavailable` naming the Redis dependency and the
 * manual path instead of pretending delivery succeeded.
 */
export class RedisReplicaFanoutTransport implements ReplicaFanoutTransport {
    constructor(
        private readonly client: RedisFanoutClient | null,
        private readonly manualPath: string = REDIS_MANUAL_PATH
    ) {}

    private unavailable(reason: string): ReplicaFanoutUnavailable {
        return new ReplicaFanoutUnavailable({
            dependency: 'redis',
            manualPath: this.manualPath,
            reason,
        })
    }

    publish(
        channel: string,
        envelope: ReplicaFanoutEnvelope
    ): ReturnType<ReplicaFanoutTransport['publish']> {
        if (this.client === null) {
            return Effect.fail(
                this.unavailable('The Redis fan-out client is not configured.')
            )
        }
        const client = this.client
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                await client.publish(channel, JSON.stringify(envelope))
                signal.throwIfAborted()
            },
            catch: (cause) =>
                new ReplicaFanoutPublishFailed({
                    channel,
                    reason: reasonOf(cause),
                }),
        })
    }

    subscribe(
        channel: string
    ): ReturnType<ReplicaFanoutTransport['subscribe']> {
        if (this.client === null) {
            return Stream.fail(
                this.unavailable('The Redis fan-out client is not configured.')
            )
        }
        const client = this.client
        const manualPath = this.manualPath
        return Stream.callback<
            ReplicaFanoutEnvelope,
            ReplicaFanoutTransportError
        >((queue) =>
            Effect.gen(function* () {
                const off = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const unsubscribe = await client.subscribe(
                            channel,
                            (message) => {
                                try {
                                    const parsed: unknown = JSON.parse(message)
                                    if (
                                        parsed !== null &&
                                        typeof parsed === 'object' &&
                                        (parsed as ReplicaFanoutEnvelope)
                                            .channel === channel
                                    ) {
                                        Queue.offerUnsafe(
                                            queue,
                                            parsed as ReplicaFanoutEnvelope
                                        )
                                    }
                                } catch {
                                    // Ignore malformed pub/sub frames.
                                }
                            }
                        )
                        if (signal.aborted) {
                            await unsubscribe()
                            signal.throwIfAborted()
                        }
                        return unsubscribe
                    },
                    catch: (cause) =>
                        new ReplicaFanoutUnavailable({
                            dependency: 'redis',
                            manualPath,
                            reason: reasonOf(cause),
                        }),
                })
                yield* Effect.addFinalizer(() =>
                    Effect.promise(async () => {
                        try {
                            await off()
                        } catch {
                            // Cleanup failure must not mask stream completion.
                        }
                    })
                )
            })
        )
    }
}
