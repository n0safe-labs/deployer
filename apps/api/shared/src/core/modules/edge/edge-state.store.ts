/**
 * EdgeStateStore — where an edge provider keeps what it created (tunnel ids, credentials…), replicated to every member.
 *
 * One cluster setting per provider (`edge.<provider id>`), validated by the provider's own schema, so providers never
 * collide and never need a migration of someone else's shape.
 *
 * Credentials stored here (a connector token) replicate to every member: a connector may be scheduled on any node, and
 * members are admitted, WireGuard-encrypted peers — the same trust boundary as the cluster itself. They NEVER travel to a
 * client: providers report `EdgeStatus` facts, not their state.
 */

import { Context, Effect } from 'effect'

import { EdgeStateConflict, EdgeStateFailure } from './edge.errors'

import type { ClusterSettingsShape } from '../mesh-node/cluster-settings'
import type z from 'zod/v4'

export function edgeStateKey(providerId: string): string {
    return `edge.${providerId}`
}

export type EdgeStateStoreShape = {
    /** The provider's state, or null when it has none (never provisioned, torn down, malformed). */
    readonly read: <T extends z.ZodType>(
        providerId: string,
        schema: T
    ) => Effect.Effect<z.output<T> | null, EdgeStateFailure>
    /** A write that cannot be stored FAILS: an operator's choice is never silently dropped. */
    readonly write: <T extends z.ZodType>(
        providerId: string,
        schema: T,
        value: z.input<T>
    ) => Effect.Effect<void, EdgeStateFailure | EdgeStateConflict>
    /** Forget the provider's state. Written as `null` so the removal replicates like any write. */
    readonly clear: (
        providerId: string
    ) => Effect.Effect<void, EdgeStateFailure | EdgeStateConflict>
}

export class EdgeStateStore extends Context.Service<
    EdgeStateStore,
    EdgeStateStoreShape
>()('shared/EdgeStateStore') {
    static readonly live = class EdgeStateStoreImpl implements EdgeStateStoreShape {
        constructor(
            private readonly settings: Pick<
                ClusterSettingsShape,
                'read' | 'readEntry' | 'write'
            >
        ) {}

        private readonly failed =
            (operation: string) =>
            (cause: unknown): EdgeStateFailure =>
                new EdgeStateFailure({ operation, cause })

        /**
         * A compare-and-set write of the provider's key (NET-049): the revision is read first, so two operators (or two
         * API replicas) cannot silently overwrite each other's provider state.
         */
        private writeState(
            providerId: string,
            value: unknown
        ): Effect.Effect<
            void,
            EdgeStateFailure | EdgeStateConflict
        > {
            const key = edgeStateKey(providerId)
            return this.settings.readEntry(key).pipe(
                Effect.mapError(this.failed('read')),
                Effect.flatMap((current) =>
                    this.settings.write(
                        key,
                        value,
                        current?.revision ?? null
                    )
                ),
                Effect.catchTag('ClusterSettingsConflict', (conflict) =>
                    Effect.fail(
                        new EdgeStateConflict({
                            providerId,
                            currentRevision:
                                conflict.current?.revision ?? null,
                        })
                    )
                ),
                Effect.mapError((error) =>
                    error instanceof EdgeStateConflict
                        ? error
                        : this.failed('written')(error)
                )
            )
        }

        read<T extends z.ZodType>(
            providerId: string,
            schema: T
        ): Effect.Effect<z.output<T> | null, EdgeStateFailure> {
            return this.settings
                .read(edgeStateKey(providerId), schema.nullable(), null)
                .pipe(Effect.mapError(this.failed('read')))
        }

        write<T extends z.ZodType>(
            providerId: string,
            schema: T,
            value: z.input<T>
        ): Effect.Effect<void, EdgeStateFailure | EdgeStateConflict> {
            return Effect.try({
                try: () => schema.parse(value),
                catch: this.failed('validated'),
            }).pipe(
                Effect.flatMap((parsed) =>
                    this.writeState(providerId, parsed)
                )
            )
        }

        clear(
            providerId: string
        ): Effect.Effect<void, EdgeStateFailure | EdgeStateConflict> {
            return this.writeState(providerId, null)
        }
    }
}
