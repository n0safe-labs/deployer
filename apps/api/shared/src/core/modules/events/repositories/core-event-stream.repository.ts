import { eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    coreEventStreamDefinitionSchema,
    type CoreEventStreamDefinition,
} from '@deployer/contracts-entities'
import type { CoreEventStreamListInput } from '@deployer/fleet-contracts'
import { coreEventStreams } from '@deployer/schema/global/platform/events'

import { listBuilder } from '../../../utils/drizzle-filter/drizzle-filter.utils'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '../../database/storage'

type CoreEventStreamRow = typeof coreEventStreams.$inferSelect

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
    /** The database is a constructor argument: the sync service exposes Streams, whose channel is fixed. */
    static readonly live = class CoreEventStreamRepositoryImpl implements CoreEventStreamRepositoryShape {
        constructor(
            private readonly database: Context.Service.Shape<
                typeof DatabasePort
            >
        ) {}

        findMany(
            input: CoreEventStreamListInput | undefined
        ): ReturnType<CoreEventStreamRepositoryShape['findMany']> {
            return storage(this.database, async (db) => {
                const sort = input?.sortBy ?? 'createdAt'
                const direction = input?.sortDirection ?? 'desc'

                return listBuilder(input?.filter)
                    .filter({
                        name: coreEventStreams.name,
                        namespace: coreEventStreams.namespace,
                        isActive: coreEventStreams.isActive,
                        scope: coreEventStreams.scope,
                        scopeId: coreEventStreams.scopeId,
                        createdBy: coreEventStreams.createdBy,
                    })
                    .order(
                        sort,
                        direction,
                        {
                            createdAt: coreEventStreams.createdAt,
                            updatedAt: coreEventStreams.updatedAt,
                            name: coreEventStreams.name,
                            namespace: coreEventStreams.namespace,
                        },
                        coreEventStreams.createdAt
                    )
                    .pagination({
                        limit: input?.limit ?? 20,
                        offset: input?.offset ?? 0,
                    })
                    .execute(db, coreEventStreams)
            }).pipe(
                Effect.map((result) => ({
                    data: result.data.map(toDto),
                    meta: result.meta,
                }))
            )
        }

        findById(
            id: string
        ): ReturnType<CoreEventStreamRepositoryShape['findById']> {
            return storage(this.database, (db) =>
                db
                    .select()
                    .from(coreEventStreams)
                    .where(eq(coreEventStreams.id, id))
                    .limit(1)
            ).pipe(Effect.map(([row]) => (row ? toDto(row) : null)))
        }
    }
}
