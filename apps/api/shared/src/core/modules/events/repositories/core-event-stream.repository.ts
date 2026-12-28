import { Context, Effect } from 'effect'

import {
    coreEventStreamDefinitionSchema,
    type CoreEventStreamDefinition,
} from '@deployer/contracts-entities'
import type { CoreEventStreamListInput } from '@deployer/fleet-contracts'

import { PlatformControlStore } from '../../platform-control/platform-control.store'
import { type StorageFailure } from '../../database/storage'

import type { CoreEventStreamRow } from '../../platform-control/platform-control.store'

function toDto(row: CoreEventStreamRow): CoreEventStreamDefinition {
    return coreEventStreamDefinitionSchema.parse({
        ...row,
        description: row.description ?? null,
        scopeId: row.scopeId ?? null,
        filters: row.filters ?? null,
        createdBy: row.createdBy ?? null,
        createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(),
    })
}

export type CoreEventStreamPage = {
    data: CoreEventStreamDefinition[]
    meta: {
        total: number
        limit: number
        offset: number
        hasMore: boolean
    }
}

export type CoreEventStreamRepositoryShape = {
    readonly findMany: (
        input: CoreEventStreamListInput | undefined
    ) => Effect.Effect<CoreEventStreamPage, StorageFailure>
    readonly findById: (
        id: string
    ) => Effect.Effect<CoreEventStreamDefinition | null, StorageFailure>
}

export class CoreEventStreamRepository extends Context.Service<
    CoreEventStreamRepository,
    CoreEventStreamRepositoryShape
>()('shared/CoreEventStreamRepository') {
    /** Platform-control state is yielded from the Effect context; there is no direct-database path. */
    static readonly live = class CoreEventStreamRepositoryImpl implements CoreEventStreamRepositoryShape {
        findMany(
            input: CoreEventStreamListInput | undefined
        ): ReturnType<CoreEventStreamRepositoryShape['findMany']> {
            // The public shape keeps its original requirement channel so
            // CoreEventSyncService's declared Effect/Stream signatures stay
            // unchanged; PlatformControlStore is still required at runtime.
            return Effect.gen(function* () {
                const platform = yield* PlatformControlStore
                const result = yield* platform.listCoreEventStreams(input)
                return {
                    data: result.data.map(toDto),
                    meta: result.meta,
                }
            }) as unknown as ReturnType<
                CoreEventStreamRepositoryShape['findMany']
            >
        }

        findById(
            id: string
        ): ReturnType<CoreEventStreamRepositoryShape['findById']> {
            return Effect.gen(function* () {
                const platform = yield* PlatformControlStore
                const row = yield* platform.findCoreEventStreamById(id)
                return row ? toDto(row) : null
            }) as unknown as ReturnType<
                CoreEventStreamRepositoryShape['findById']
            >
        }
    }
}
