import { desc, eq } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import {
    regionFailoverDecisions,
    type RegionFailoverDecisionInsert,
    type RegionFailoverDecisionRow,
} from '@deployer/nest-schema/global/fleet/region-failover-decision'
import {
    DatabasePort,
    StorageFailure,
    storage,
} from '@deployer/shared/core/modules/database/storage'

/**
 * The single data-access layer for `region_failover_decisions`. Drizzle only: no
 * decision rule lives here.
 */
export type RegionFailoverDecisionRepositoryShape = {
    readonly insert: (
        decision: RegionFailoverDecisionInsert
    ) => Effect.Effect<RegionFailoverDecisionRow, StorageFailure, DatabasePort>
    readonly list: (
        environmentId: string | undefined,
        limit: number
    ) => Effect.Effect<
        RegionFailoverDecisionRow[],
        StorageFailure,
        DatabasePort
    >
}

export class RegionFailoverDecisionRepository extends Context.Service<
    RegionFailoverDecisionRepository,
    RegionFailoverDecisionRepositoryShape
>()('fleet/RegionFailoverDecisionRepository') {
    static readonly live = class RegionFailoverDecisionRepositoryImpl implements RegionFailoverDecisionRepositoryShape {
        insert(
            decision: RegionFailoverDecisionInsert
        ): ReturnType<RegionFailoverDecisionRepositoryShape['insert']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, (db) =>
                    db
                        .insert(regionFailoverDecisions)
                        .values(decision)
                        .returning()
                )
                const row = rows[0]
                if (row === undefined) {
                    return yield* Effect.fail(
                        new StorageFailure({
                            cause: new Error(
                                'region_failover_decisions insert returned no row'
                            ),
                        })
                    )
                }
                return row
            })
        }

        list(
            environmentId: string | undefined,
            limit: number
        ): ReturnType<RegionFailoverDecisionRepositoryShape['list']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                return yield* storage(database, (db) =>
                    db
                        .select()
                        .from(regionFailoverDecisions)
                        .where(
                            environmentId === undefined
                                ? undefined
                                : eq(
                                      regionFailoverDecisions.environmentId,
                                      environmentId
                                  )
                        )
                        .orderBy(desc(regionFailoverDecisions.decidedAt))
                        .limit(limit)
                )
            })
        }
    }
}
