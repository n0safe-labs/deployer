import { and, desc, eq, ne } from 'drizzle-orm'
import { Effect } from 'effect'

import { clusterNodes } from '@deployer/schema/global/fleet/cluster'
import {
    nodeTelemetryIngests,
    nodeTelemetrySnapshots,
} from '@deployer/schema/global/fleet/node-telemetry'
import { attempt } from '@deployer/shared/core/utils/effects'

import { FleetDatabasePort } from '../fleet/repositories/fleet.repository'

import type { NodeTelemetryRepositoryShape } from './node-telemetry.ports'

/**
 * Drizzle access for node telemetry snapshots and the ingest audit ledger.
 * Every query is tenant-scoped where the table has an organization column.
 */
export class NodeTelemetryRepositoryImpl implements NodeTelemetryRepositoryShape {
    findNodeByNodeId(
        nodeId: string
    ): ReturnType<NodeTelemetryRepositoryShape['findNodeByNodeId']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* attempt(async () => {
                const [row] = await database.db
                    .select({
                        nodeId: clusterNodes.nodeId,
                        status: clusterNodes.status,
                    })
                    .from(clusterNodes)
                    .where(eq(clusterNodes.nodeId, nodeId))
                    .limit(1)
                return row === undefined
                    ? null
                    : {
                          nodeId: row.nodeId,
                          status: row.status,
                      }
            })
        })
    }

    findSnapshotByIdempotencyKey(
        organizationId: string,
        idempotencyKey: string
    ): ReturnType<
        NodeTelemetryRepositoryShape['findSnapshotByIdempotencyKey']
    > {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* attempt(async () => {
                const [row] = await database.db
                    .select()
                    .from(nodeTelemetrySnapshots)
                    .where(
                        and(
                            eq(
                                nodeTelemetrySnapshots.organizationId,
                                organizationId
                            ),
                            eq(
                                nodeTelemetrySnapshots.idempotencyKey,
                                idempotencyKey
                            )
                        )
                    )
                    .limit(1)
                return row ?? null
            })
        })
    }

    findLatestSnapshot(
        organizationId: string,
        nodeId: string
    ): ReturnType<NodeTelemetryRepositoryShape['findLatestSnapshot']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* attempt(async () => {
                const [row] = await database.db
                    .select()
                    .from(nodeTelemetrySnapshots)
                    .where(
                        and(
                            eq(
                                nodeTelemetrySnapshots.organizationId,
                                organizationId
                            ),
                            eq(nodeTelemetrySnapshots.nodeId, nodeId)
                        )
                    )
                    .orderBy(
                        desc(nodeTelemetrySnapshots.receivedAt),
                        desc(nodeTelemetrySnapshots.collectedAt)
                    )
                    .limit(1)
                return row ?? null
            })
        })
    }

    listSnapshots(
        organizationId: string,
        nodeId: string,
        limit: number
    ): ReturnType<NodeTelemetryRepositoryShape['listSnapshots']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* attempt(async () => {
                return database.db
                    .select()
                    .from(nodeTelemetrySnapshots)
                    .where(
                        and(
                            eq(
                                nodeTelemetrySnapshots.organizationId,
                                organizationId
                            ),
                            eq(nodeTelemetrySnapshots.nodeId, nodeId)
                        )
                    )
                    .orderBy(
                        desc(nodeTelemetrySnapshots.receivedAt),
                        desc(nodeTelemetrySnapshots.collectedAt)
                    )
                    .limit(limit)
            })
        })
    }

    existsSnapshotOutsideOrganization(
        organizationId: string,
        nodeId: string
    ): ReturnType<
        NodeTelemetryRepositoryShape['existsSnapshotOutsideOrganization']
    > {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* attempt(async () => {
                const [row] = await database.db
                    .select({ id: nodeTelemetrySnapshots.id })
                    .from(nodeTelemetrySnapshots)
                    .where(
                        and(
                            eq(nodeTelemetrySnapshots.nodeId, nodeId),
                            ne(
                                nodeTelemetrySnapshots.organizationId,
                                organizationId
                            )
                        )
                    )
                    .limit(1)
                return row !== undefined
            })
        })
    }

    insertSnapshot(
        values: Parameters<NodeTelemetryRepositoryShape['insertSnapshot']>[0]
    ): ReturnType<NodeTelemetryRepositoryShape['insertSnapshot']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* attempt(async () => {
                const [row] = await database.db
                    .insert(nodeTelemetrySnapshots)
                    .values(values)
                    .onConflictDoNothing()
                    .returning()
                return row ?? null
            })
        })
    }

    insertIngest(
        values: Parameters<NodeTelemetryRepositoryShape['insertIngest']>[0]
    ): ReturnType<NodeTelemetryRepositoryShape['insertIngest']> {
        return Effect.gen(function* () {
            const database = yield* FleetDatabasePort
            return yield* attempt(async () => {
                const [row] = await database.db
                    .insert(nodeTelemetryIngests)
                    .values(values)
                    .returning()
                if (row === undefined) {
                    throw new Error('ingest audit row was not returned')
                }
                return row
            })
        })
    }
}
