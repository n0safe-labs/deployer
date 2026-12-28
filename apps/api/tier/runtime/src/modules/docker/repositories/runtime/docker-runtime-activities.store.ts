import { desc, eq, lt } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { dockerRuntimeActivities } from '@deployer/schema/global/runtime/docker-runtime-activity'

import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

import type {
    RuntimeActivityRow,
    buildRuntimeActivityRecord,
} from './runtime-activity-mapping'

export type DockerRuntimeActivitiesStoreShape = {
    /** Store an activity; one with the same fingerprint is already there and is left alone. */
    readonly insert: (
        record: ReturnType<typeof buildRuntimeActivityRecord>
    ) => Effect.Effect<void, StorageFailure, DatabasePort>
    /** The most recent activities, newest first. */
    readonly listRecent: (
        limit: number
    ) => Effect.Effect<RuntimeActivityRow[], StorageFailure, DatabasePort>
    readonly findById: (
        id: string
    ) => Effect.Effect<RuntimeActivityRow | null, StorageFailure, DatabasePort>
    /** Delete every activity that occurred before `cutoff`; returns how many rows were removed. */
    readonly deleteOlderThan: (
        cutoff: Date
    ) => Effect.Effect<number, StorageFailure, DatabasePort>
}

/** Persisted docker runtime activities; a constant that reads the database from the Effect context when it runs. */
export class DockerRuntimeActivitiesStore extends Context.Service<
    DockerRuntimeActivitiesStore,
    DockerRuntimeActivitiesStoreShape
>()('runtime/DockerRuntimeActivitiesStore') {
    static readonly live = class DockerRuntimeActivitiesStoreImpl implements DockerRuntimeActivitiesStoreShape {
        insert = (record: ReturnType<typeof buildRuntimeActivityRecord>) =>
            Effect.gen(function* () {
                const database = yield* DatabasePort
                yield* storage(database, (db) =>
                    db
                        .insert(dockerRuntimeActivities)
                        .values(record)
                        .onConflictDoNothing({
                            target: [dockerRuntimeActivities.eventFingerprint],
                        })
                ).pipe(Effect.asVoid)
            })

        listRecent = (limit: number) =>
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(dockerRuntimeActivities)
                        .orderBy(desc(dockerRuntimeActivities.occurredAt))
                        .limit(limit)
                )
            })

        findById = (id: string) =>
            Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .select()
                        .from(dockerRuntimeActivities)
                        .where(eq(dockerRuntimeActivities.id, id))
                        .limit(1)
                )
                return rows[0] ?? null
            })

        deleteOlderThan = (cutoff: Date) =>
            Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    Effect.gen(function* () {
                        // `rowCount` rather than `returning`: a first prune can remove hundreds of
                        // thousands of rows, and the ids are of no use to the caller.
                        const result = yield* db
                            .delete(dockerRuntimeActivities)
                            .where(
                                lt(dockerRuntimeActivities.occurredAt, cutoff)
                            )
                        return result.rowCount ?? 0
                    })
                )
            })
    }
}
