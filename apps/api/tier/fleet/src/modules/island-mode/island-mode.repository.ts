import { and, desc, eq } from 'drizzle-orm'
import { Effect } from 'effect'

import {
    islandModeTransitions,
    type IslandModeTransitionInsert,
    type IslandModeTransitionRow,
} from '@deployer/schema/global/fleet/island-mode'
import { attempt } from '@deployer/shared/core/utils/effects'

import { FleetDatabasePort } from '../fleet/repositories/fleet.repository'

import type { IslandTransitionRepositoryShape } from './island-mode.ports'

/** Drizzle access for the island-mode transition ledger. Every query is tenant scoped. */
export class IslandTransitionRepositoryImpl implements IslandTransitionRepositoryShape {
    record(
        values: IslandModeTransitionInsert
    ): ReturnType<IslandTransitionRepositoryShape['record']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* attempt(async () => {
                const [row] = await database.db
                    .insert(islandModeTransitions)
                    .values(values)
                    .returning()
                if (row === undefined) {
                    throw new Error(
                        'island mode transition row was not returned'
                    )
                }
                return row
            })
        })
    }

    latestForNode(
        organizationId: string,
        nodeId: string
    ): ReturnType<IslandTransitionRepositoryShape['latestForNode']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* attempt(async () => {
                const [row] = await database.db
                    .select()
                    .from(islandModeTransitions)
                    .where(
                        and(
                            eq(
                                islandModeTransitions.organizationId,
                                organizationId
                            ),
                            eq(islandModeTransitions.nodeId, nodeId)
                        )
                    )
                    .orderBy(
                        desc(islandModeTransitions.observedAt),
                        desc(islandModeTransitions.createdAt)
                    )
                    .limit(1)
                return row ?? null
            })
        })
    }

    listRecent(
        organizationId: string,
        nodeId: string,
        limit: number
    ): ReturnType<IslandTransitionRepositoryShape['listRecent']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* attempt(async () => {
                return database.db
                    .select()
                    .from(islandModeTransitions)
                    .where(
                        and(
                            eq(
                                islandModeTransitions.organizationId,
                                organizationId
                            ),
                            eq(islandModeTransitions.nodeId, nodeId)
                        )
                    )
                    .orderBy(
                        desc(islandModeTransitions.observedAt),
                        desc(islandModeTransitions.createdAt)
                    )
                    .limit(limit)
            })
        })
    }
}

export type { IslandModeTransitionRow }
