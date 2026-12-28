import { and, eq, isNull, sql } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { databaseBranches } from '@deployer/schema/global/runtime/database-branch'
import {
    DatabasePort,
    storage,
} from '@deployer/shared/core/modules/database/storage'

import { RuntimeConflict } from '../../../core/runtime.errors'

export type DatabaseDependencyStoreShape = DatabaseDependencyStoreImpl

/**
 * What a managed database would leave behind (C08).
 *
 * This reads ONLY `database_branches`; the branch repository belongs to the
 * deployment module and is not imported here. `source_database_id` is a
 * semantic reference with no foreign key on purpose — a branch's history
 * outlives a removed source — so a delete must count active rows itself and
 * refuse rather than cascade or orphan them.
 */
export class DatabaseDependencyStoreImpl {
    countActiveBranches(databaseId: string) {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, (db) =>
                Effect.gen(function* () {
                    const [row] = yield* db
                        .select({
                            count: sql<number>`count(*)::int`,
                        })
                        .from(databaseBranches)
                        .where(
                            and(
                                eq(
                                    databaseBranches.sourceDatabaseId,
                                    databaseId
                                ),
                                isNull(databaseBranches.deletedAt)
                            )
                        )
                    return row?.count ?? 0
                })
            ).pipe(
                Effect.catch((cause) =>
                    Effect.fail(
                        new RuntimeConflict({
                            reason: `Failed to count active database branches: ${
                                cause instanceof Error
                                    ? cause.message
                                    : String(cause)
                            }`,
                        })
                    )
                )
            )
        })
    }
}

export class DatabaseDependencyStore extends Context.Service<
    DatabaseDependencyStore,
    DatabaseDependencyStoreShape
>()('runtime/DatabaseDependencyStore') {
    static readonly live: DatabaseDependencyStoreShape =
        new DatabaseDependencyStoreImpl()
}
