import { Context, Effect, Stream } from 'effect'

import {
    ReplicaStaleFence,
    type ReplicaFanoutTransportError,
} from './replica-fanout.errors'
import {
    REPLICA_FANOUT_CHANNELS,
    type ReplicaFanoutBus,
} from './replica-fanout.port'

export type ReplicaCacheEntry = {
    readonly namespace: string
    readonly key: string
    readonly value: unknown
    readonly epoch: number
    readonly version: number
    readonly updatedAt: string
}

export type ReplicaCacheInvalidation = {
    readonly kind: 'set' | 'delete'
    readonly namespace: string
    readonly key: string
    readonly epoch: number
    readonly version: number
    readonly originReplica: string
    readonly emittedAt: string
}

export type ReplicaSafeCacheShape = {
    readonly get: (
        namespace: string,
        key: string
    ) => Effect.Effect<ReplicaCacheEntry | null>
    readonly set: (input: {
        readonly namespace: string
        readonly key: string
        readonly value: unknown
        readonly epoch: number
    }) => Effect.Effect<
        ReplicaCacheEntry,
        ReplicaStaleFence | ReplicaFanoutTransportError
    >
    readonly delete: (input: {
        readonly namespace: string
        readonly key: string
        readonly epoch?: number
    }) => Effect.Effect<
        boolean,
        ReplicaStaleFence | ReplicaFanoutTransportError
    >
    readonly invalidations: () => Stream.Stream<
        ReplicaCacheInvalidation,
        ReplicaFanoutTransportError
    >
    readonly applyInvalidation: (
        invalidation: ReplicaCacheInvalidation
    ) => Effect.Effect<void>
    /** Subscribes to peer invalidations until interrupted or the bus fails. */
    readonly listen: () => Effect.Effect<void, ReplicaFanoutTransportError>
}

function cacheKey(namespace: string, key: string): string {
    return `${namespace}\u0000${key}`
}

function isInvalidation(value: unknown): value is ReplicaCacheInvalidation {
    if (value === null || typeof value !== 'object') return false
    const record = value as Record<string, unknown>
    return (
        (record.kind === 'set' || record.kind === 'delete') &&
        typeof record.namespace === 'string' &&
        typeof record.key === 'string' &&
        typeof record.epoch === 'number' &&
        typeof record.version === 'number' &&
        typeof record.originReplica === 'string' &&
        typeof record.emittedAt === 'string'
    )
}

/**
 * Replica-safe cache keyed by namespace/key with epoch/version.
 *
 * Writes carry a fencing epoch: a write older than the local entry or the last
 * invalidation received for the key is refused with `ReplicaStaleFence`.
 * Mutations broadcast an invalidation over the shared bus so peer replicas drop
 * their local copy instead of serving stale data.
 */
export class ReplicaSafeCache extends Context.Service<
    ReplicaSafeCache,
    ReplicaSafeCacheShape
>()('fleet/ReplicaSafeCache') {
    static readonly live = class ReplicaSafeCacheImpl implements ReplicaSafeCacheShape {
        private readonly entries = new Map<string, ReplicaCacheEntry>()
        private readonly floors = new Map<
            string,
            { readonly epoch: number; readonly version: number }
        >()

        constructor(
            private readonly bus: ReplicaFanoutBus,
            private readonly now: () => Date = () => new Date()
        ) {}

        get(
            namespace: string,
            key: string
        ): ReturnType<ReplicaSafeCacheShape['get']> {
            return Effect.succeed(
                this.entries.get(cacheKey(namespace, key)) ?? null
            )
        }

        set(
            input: Parameters<ReplicaSafeCacheShape['set']>[0]
        ): ReturnType<ReplicaSafeCacheShape['set']> {
            const self = this
            return Effect.gen(function* () {
                const id = cacheKey(input.namespace, input.key)
                const existing = self.entries.get(id)
                const floor = self.floors.get(id)
                const expectedEpoch = Math.max(
                    existing?.epoch ?? 0,
                    floor?.epoch ?? 0
                )
                if (input.epoch < expectedEpoch) {
                    return yield* Effect.fail(
                        new ReplicaStaleFence({
                            duty: `${input.namespace}/${input.key}`,
                            epoch: input.epoch,
                            expectedEpoch,
                            actualEpoch: input.epoch,
                            reason: 'The cache write carries a stale fencing epoch.',
                        })
                    )
                }
                const version =
                    Math.max(existing?.version ?? 0, floor?.version ?? 0) + 1
                const emittedAt = self.now().toISOString()
                yield* self.bus.publish({
                    channel: REPLICA_FANOUT_CHANNELS.cache,
                    payload: {
                        kind: 'set',
                        namespace: input.namespace,
                        key: input.key,
                        epoch: input.epoch,
                        version,
                        originReplica: self.bus.replicaId,
                        emittedAt,
                    } satisfies ReplicaCacheInvalidation,
                })
                const entry: ReplicaCacheEntry = {
                    namespace: input.namespace,
                    key: input.key,
                    value: input.value,
                    epoch: input.epoch,
                    version,
                    updatedAt: emittedAt,
                }
                self.entries.set(id, entry)
                self.floors.set(id, {
                    epoch: input.epoch,
                    version,
                })
                return entry
            })
        }

        delete(
            input: Parameters<ReplicaSafeCacheShape['delete']>[0]
        ): ReturnType<ReplicaSafeCacheShape['delete']> {
            const self = this
            return Effect.gen(function* () {
                const id = cacheKey(input.namespace, input.key)
                const existing = self.entries.get(id)
                const floor = self.floors.get(id)
                const expectedEpoch = Math.max(
                    existing?.epoch ?? 0,
                    floor?.epoch ?? 0
                )
                const epoch = input.epoch ?? expectedEpoch
                if (epoch < expectedEpoch) {
                    return yield* Effect.fail(
                        new ReplicaStaleFence({
                            duty: `${input.namespace}/${input.key}`,
                            epoch,
                            expectedEpoch,
                            actualEpoch: epoch,
                            reason: 'The cache delete carries a stale fencing epoch.',
                        })
                    )
                }
                const version =
                    Math.max(existing?.version ?? 0, floor?.version ?? 0) + 1
                const emittedAt = self.now().toISOString()
                yield* self.bus.publish({
                    channel: REPLICA_FANOUT_CHANNELS.cache,
                    payload: {
                        kind: 'delete',
                        namespace: input.namespace,
                        key: input.key,
                        epoch,
                        version,
                        originReplica: self.bus.replicaId,
                        emittedAt,
                    } satisfies ReplicaCacheInvalidation,
                })
                self.entries.delete(id)
                self.floors.set(id, { epoch, version })
                return existing !== undefined
            })
        }

        invalidations(): ReturnType<ReplicaSafeCacheShape['invalidations']> {
            const self = this
            return this.bus.subscribe(REPLICA_FANOUT_CHANNELS.cache).pipe(
                Stream.filter(
                    (envelope) => envelope.originReplica !== self.bus.replicaId
                ),
                Stream.map((envelope) => envelope.payload),
                Stream.filter(isInvalidation)
            )
        }

        applyInvalidation(
            invalidation: ReplicaCacheInvalidation
        ): ReturnType<ReplicaSafeCacheShape['applyInvalidation']> {
            return Effect.sync(() => {
                const id = cacheKey(invalidation.namespace, invalidation.key)
                const floor = this.floors.get(id)
                if (
                    floor !== undefined &&
                    (floor.epoch > invalidation.epoch ||
                        (floor.epoch === invalidation.epoch &&
                            floor.version > invalidation.version))
                ) {
                    return
                }
                this.entries.delete(id)
                this.floors.set(id, {
                    epoch: invalidation.epoch,
                    version: invalidation.version,
                })
            })
        }

        listen(): ReturnType<ReplicaSafeCacheShape['listen']> {
            const self = this
            return this.invalidations().pipe(
                Stream.runForEach((invalidation) =>
                    self.applyInvalidation(invalidation)
                )
            )
        }
    }
}
