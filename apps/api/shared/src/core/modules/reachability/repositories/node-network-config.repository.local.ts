import { eq } from 'drizzle-orm'
import { Effect } from 'effect'

import { nodeNetworkConfig } from '@deployer/schema/global/fleet/node-network-config'

import { storage, type DatabasePort } from '../../database/storage'

import type { NodeNetworkConfigRepositoryShape } from './node-network-config.repository'
import type { Context } from 'effect'

/**
 * The database-backed implementation of `NodeNetworkConfigRepository`.
 *
 * The connection is a constructor argument (the Effect port, not the Nest service that owns it), so a query reads the
 * CURRENT pool: the global database is a placeholder at boot and is initialised later.
 */
export class NodeNetworkConfigRepositoryLocal
    implements NodeNetworkConfigRepositoryShape
{
    constructor(
        private readonly database: Context.Service.Shape<typeof DatabasePort>
    ) {}

    findByNodeId(
        nodeId: string
    ): ReturnType<NodeNetworkConfigRepositoryShape['findByNodeId']> {
        return storage(this.database, (db) =>
            db
                .select()
                .from(nodeNetworkConfig)
                .where(eq(nodeNetworkConfig.nodeId, nodeId))
                .limit(1)
        ).pipe(Effect.map((rows) => rows[0] ?? null))
    }

    list(): ReturnType<NodeNetworkConfigRepositoryShape['list']> {
        return storage(this.database, (db) =>
            db
                .select()
                .from(nodeNetworkConfig)
                .orderBy(nodeNetworkConfig.updatedAt)
        )
    }

    upsert(
        input: Parameters<NodeNetworkConfigRepositoryShape['upsert']>[0]
    ): ReturnType<NodeNetworkConfigRepositoryShape['upsert']> {
        const values = {
            nodeId: input.nodeId,
            publicAddress: input.publicAddress,
            addressKind: input.addressKind,
            updatedAt: new Date(),
        }
        return storage(this.database, (db) =>
            db.insert(nodeNetworkConfig).values(values).onConflictDoUpdate({
                target: nodeNetworkConfig.nodeId,
                set: values,
            })
        ).pipe(Effect.asVoid)
    }

    deleteByNodeId(
        nodeId: string
    ): ReturnType<NodeNetworkConfigRepositoryShape['deleteByNodeId']> {
        return storage(this.database, (db) =>
            db
                .delete(nodeNetworkConfig)
                .where(eq(nodeNetworkConfig.nodeId, nodeId))
                .returning({ nodeId: nodeNetworkConfig.nodeId })
        ).pipe(Effect.map((rows) => rows.length))
    }
}
