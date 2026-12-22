import { randomUUID } from 'node:crypto'

import { Context, Effect, Stream } from 'effect'

import {
    RuntimeReplicaStaleFence,
    type RuntimeReplicaFanoutTransportError,
} from './runtime-replica-fanout.errors'
import {
    RUNTIME_REPLICA_CACHE_CHANNEL,
    type RuntimeReplicaFanoutBusPort,
    type RuntimeReplicaFanoutEnvelope,
} from './runtime-replica-fanout.port'

export type RuntimeReplicaCacheEntry = {
    readonly namespace: string
    readonly key: string
    readonly value: unknown
    readonly epoch: number
    readonly version: number
    readonly updatedAt: string
}

export type RuntimeReplicaCacheInvalidation = {
    readonly kind: 'set' | 'delete'
    readonly namespace: string
    readonly key: string
    readonly epoch: number
    readonly version: number
    readonly originReplica: string
    readonly emittedAt: string
}

export type RuntimeReplicaSafeCacheShape = {
    readonly get: (
        namespace: string,
        key: string
    ) => Effect.Effect<RuntimeReplicaCacheEntry | null>
    readonly set: (input: {
        readonly namespace: string
        readonly key: string
        readonly value: unknown
        readonly epoch: number
    }) => Effect.Effect<
        RuntimeReplicaCacheEntry,
        RuntimeReplicaStaleFence | RuntimeReplicaFanoutTransportError
    >
    readonly delete: (input: {
        readonly namespace: string
        readonly key: string
        readonly epoch?: number
    }) => Effect.Effect<
        boolean,
        RuntimeReplicaStaleFence | RuntimeReplicaFanoutTransportError
    >
    readonly invalidations: () => Stream.Stream<
        RuntimeReplicaCacheInvalidation,
        RuntimeReplicaFanoutTransportError
    >
    readonly applyInvalidation: (
        invalidation: RuntimeReplicaCacheInvalidation
    ) => Effect.Effect<void>
    readonly listen: () => Effect.Effect<
        void,
        RuntimeReplicaFanoutTransportError
    >
}

function cacheKey(namespace: string, key: string): string {
    return `${namespace}\u0000${key}`
}

function isInvalidation(
    value: unknown
): value is RuntimeReplicaCacheInvalidation {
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
 * Replica-safe runtime cache with epoch/version fencing and bus invalidation.
 *
 * A stale write (older than the local entry or a peer invalidation floor) is
 * refused with `RuntimeReplicaStaleFence`. Mutations publish an invalidation
 * over the shared bus so peer replicas evict their copy instead of serving
 * stale runtime data.
 */
export class RuntimeReplicaSafeCache extends Context.Service<
    RuntimeReplicaSafeCache,
    RuntimeReplicaSafeCacheShape
>()('runtime/ReplicaSafeCache') {
    static readonly live = class RuntimeReplicaSafeCacheImpl implements RuntimeReplicaSafeCacheShape {
        private readonly entries = new Map<string, RuntimeReplicaCacheEntry>()
        private readonly floors = new Map<
            string,
            { readonly epoch: number; readonly version: number }
        >()
        private sequence = 0

        constructor(
            private readonly bus: RuntimeReplicaFanoutBusPort,
            private readonly replicaId: string = randomUUID(),
            private readonly now: () => Date = () => new Date()
        ) {}

        get(
            namespace: string,
            key: string
        ): ReturnType<RuntimeReplicaSafeCacheShape['get']> {
            return Effect.succeed(
                this.entries.get(cacheKey(namespace, key)) ?? null
            )
        }

        set(
            input: Parameters<RuntimeReplicaSafeCacheShape['set']>[0]
        ): ReturnType<RuntimeReplicaSafeCacheShape['set']> {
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
                        new RuntimeReplicaStaleFence({
                            duty: `${input.namespace}/${input.key}`,
                            epoch: input.epoch,
                            expectedEpoch,
                            actualEpoch: input.epoch,
                            reason: 'The runtime cache write carries a stale fencing epoch.',
                        })
                    )
                }
                const version =
                    Math.max(existing?.version ?? 0, floor?.version ?? 0) + 1
                const invalidation: RuntimeReplicaCacheInvalidation = {
                    kind: 'set',
                    namespace: input.namespace,
                    key: input.key,
                    epoch: input.epoch,
                    version,
                    originReplica: self.replicaId,
                    emittedAt: self.now().toISOString(),
                }
                yield* self.publishInvalidation(invalidation)
                const entry: RuntimeReplicaCacheEntry = {
                    namespace: input.namespace,
                    key: input.key,
                    value: input.value,
                    epoch: input.epoch,
                    version,
                    updatedAt: invalidation.emittedAt,
                }
                self.entries.set(id, entry)
                self.floors.set(id, { epoch: input.epoch, version })
                return entry
            })
        }

        delete(
            input: Parameters<RuntimeReplicaSafeCacheShape['delete']>[0]
        ): ReturnType<RuntimeReplicaSafeCacheShape['delete']> {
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
                        new RuntimeReplicaStaleFence({
                            duty: `${input.namespace}/${input.key}`,
                            epoch,
                            expectedEpoch,
                            actualEpoch: epoch,
                            reason: 'The runtime cache delete carries a stale fencing epoch.',
                        })
                    )
                }
                const version =
                    Math.max(existing?.version ?? 0, floor?.version ?? 0) + 1
                const invalidation: RuntimeReplicaCacheInvalidation = {
                    kind: 'delete',
                    namespace: input.namespace,
                    key: input.key,
                    epoch,
                    version,
                    originReplica: self.replicaId,
                    emittedAt: self.now().toISOString(),
                }
                yield* self.publishInvalidation(invalidation)
                self.entries.delete(id)
                self.floors.set(id, { epoch, version })
                return existing !== undefined
            })
        }

        invalidations(): ReturnType<
            RuntimeReplicaSafeCacheShape['invalidations']
        > {
            const self = this
            return this.bus.subscribe(RUNTIME_REPLICA_CACHE_CHANNEL).pipe(
                Stream.filter(
                    (envelope) => envelope.originReplica !== self.replicaId
                ),
                Stream.map((envelope) => envelope.payload),
                Stream.filter(isInvalidation)
            )
        }

        applyInvalidation(
            invalidation: RuntimeReplicaCacheInvalidation
        ): ReturnType<RuntimeReplicaSafeCacheShape['applyInvalidation']> {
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

        listen(): ReturnType<RuntimeReplicaSafeCacheShape['listen']> {
            const self = this
            return this.invalidations().pipe(
                Stream.runForEach((invalidation) =>
                    self.applyInvalidation(invalidation)
                )
            )
        }

        private publishInvalidation(
            invalidation: RuntimeReplicaCacheInvalidation
        ): Effect.Effect<void, RuntimeReplicaFanoutTransportError> {
            this.sequence += 1
            const envelope: RuntimeReplicaFanoutEnvelope = {
                channel: RUNTIME_REPLICA_CACHE_CHANNEL,
                eventId: randomUUID(),
                sequence: this.sequence,
                originReplica: this.replicaId,
                payload: invalidation,
                emittedAt: invalidation.emittedAt,
            }
            return this.bus.publish(RUNTIME_REPLICA_CACHE_CHANNEL, envelope)
        }
    }
}
