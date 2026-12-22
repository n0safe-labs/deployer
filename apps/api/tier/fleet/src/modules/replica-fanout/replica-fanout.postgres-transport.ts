import { Effect, Queue, Stream } from 'effect'

import {
    ReplicaFanoutPublishFailed,
    ReplicaFanoutUnavailable,
} from './replica-fanout.errors'

import type {
    ReplicaFanoutEnvelope,
    ReplicaFanoutTransport,
    ReplicaFanoutTransportError,
} from './replica-fanout.port'

const POSTGRES_MANUAL_PATH =
    'Ensure the platform Postgres is reachable from every replica (DEPLOYER_SSE_FANOUT=postgres uses the platform database; no extra dependency is needed).'

/** Postgres NOTIFY payload ceiling: the wire protocol caps a notification at 8000 bytes. */
export const POSTGRES_NOTIFY_MAX_BYTES = 7_500

/** Structural subset of a `pg` PoolClient; avoids adding a pg dependency to the service. */
export type PostgresFanoutListenClient = {
    readonly on: (
        event: 'notification',
        listener: (message: { channel?: string; payload?: string }) => void
    ) => unknown
    readonly removeListener: (
        event: 'notification',
        listener: (message: { channel?: string; payload?: string }) => void
    ) => unknown
    readonly query: (sql: string) => Promise<unknown>
    readonly release: () => void
}

/** Structural subset of a `pg` Pool. */
export type PostgresFanoutPool = {
    readonly query: (
        sql: string,
        values?: readonly unknown[]
    ) => Promise<unknown>
    readonly connect: () => Promise<PostgresFanoutListenClient>
}

const NOTIFY_CHANNEL = /^[a-z_][a-z0-9_]*$/

function reasonOf(cause: unknown): string {
    return cause instanceof Error ? cause.message : String(cause)
}

function isEnvelopeOfChannel(
    value: unknown,
    channel: string
): value is ReplicaFanoutEnvelope {
    if (value === null || typeof value !== 'object') return false
    const record = value as Record<string, unknown>
    return (
        record.channel === channel &&
        typeof record.eventId === 'string' &&
        record.eventId !== '' &&
        typeof record.sequence === 'number' &&
        Number.isFinite(record.sequence) &&
        typeof record.originReplica === 'string' &&
        record.originReplica !== '' &&
        typeof record.emittedAt === 'string'
    )
}

/**
 * Cross-replica fan-out over Postgres LISTEN/NOTIFY.
 *
 * Notifications are at-most-once hints. The JSON envelope is bounded to
 * `POSTGRES_NOTIFY_MAX_BYTES`; an oversized envelope is refused as a typed
 * publish failure instead of being truncated or silently dropped.
 *
 * LISTEN is session state, so the stream holds one dedicated client from the
 * pool for its lifetime and releases it on every exit path.
 */
export class PostgresReplicaFanoutTransport implements ReplicaFanoutTransport {
    constructor(
        private readonly pool: PostgresFanoutPool,
        private readonly maxPayloadBytes: number = POSTGRES_NOTIFY_MAX_BYTES
    ) {}

    publish(
        channel: string,
        envelope: ReplicaFanoutEnvelope
    ): ReturnType<ReplicaFanoutTransport['publish']> {
        if (!NOTIFY_CHANNEL.test(channel)) {
            return Effect.fail(
                new ReplicaFanoutPublishFailed({
                    channel,
                    reason: 'Invalid Postgres NOTIFY channel name.',
                })
            )
        }
        const payload = JSON.stringify(envelope)
        if (Buffer.byteLength(payload, 'utf8') > this.maxPayloadBytes) {
            return Effect.fail(
                new ReplicaFanoutPublishFailed({
                    channel,
                    reason: `Envelope exceeds the ${String(this.maxPayloadBytes)}-byte NOTIFY payload ceiling.`,
                })
            )
        }
        return Effect.tryPromise({
            try: async (signal) => {
                signal.throwIfAborted()
                await this.pool.query('SELECT pg_notify($1, $2)', [
                    channel,
                    payload,
                ])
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
        if (!NOTIFY_CHANNEL.test(channel)) {
            return Stream.fail(
                new ReplicaFanoutUnavailable({
                    dependency: 'postgres',
                    manualPath: POSTGRES_MANUAL_PATH,
                    reason: 'Invalid Postgres LISTEN channel name.',
                })
            )
        }
        return Stream.callback<
            ReplicaFanoutEnvelope,
            ReplicaFanoutTransportError
        >((queue) =>
            Effect.gen({ self: this }, function* () {
                const client = yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        const connected = await this.pool.connect()
                        if (signal.aborted) {
                            connected.release()
                            signal.throwIfAborted()
                        }
                        return connected
                    },
                    catch: (cause) =>
                        new ReplicaFanoutUnavailable({
                            dependency: 'postgres',
                            manualPath: POSTGRES_MANUAL_PATH,
                            reason: reasonOf(cause),
                        }),
                })

                const handle = (message: {
                    readonly channel?: string
                    readonly payload?: string
                }) => {
                    if (
                        message.channel !== undefined &&
                        message.channel !== channel
                    ) {
                        return
                    }
                    if (message.payload === undefined) return
                    try {
                        const parsed: unknown = JSON.parse(message.payload)
                        if (isEnvelopeOfChannel(parsed, channel)) {
                            Queue.offerUnsafe(queue, parsed)
                        }
                    } catch {
                        // Malformed notification is ignored; notifications are hints only.
                    }
                }

                client.on('notification', handle)
                yield* Effect.tryPromise({
                    try: async (signal) => {
                        signal.throwIfAborted()
                        await client.query(`LISTEN ${channel}`)
                        signal.throwIfAborted()
                    },
                    catch: (cause) =>
                        new ReplicaFanoutUnavailable({
                            dependency: 'postgres',
                            manualPath: POSTGRES_MANUAL_PATH,
                            reason: reasonOf(cause),
                        }),
                }).pipe(
                    Effect.tapError(() =>
                        Effect.sync(() => {
                            client.removeListener('notification', handle)
                            client.release()
                        })
                    )
                )

                yield* Effect.addFinalizer(() =>
                    Effect.sync(() => {
                        client.removeListener('notification', handle)
                        client.release()
                    })
                )
            })
        )
    }
}
