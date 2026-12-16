import { eq } from 'drizzle-orm'
import { Context } from 'effect'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import { clusterNodes } from '@deployer/schema/global/fleet/cluster'
import type { GlobalDatabaseServiceShape } from '@deployer/shared/core/modules/database/services/global-database.service'

export type FleetRuntimeAppNodeRow = {
    readonly id: string
    readonly nodeId: string
}

export type FleetRuntimeAppRepositoryShape = {
    readonly node: (
        claims: WorkloadAssertionClaims
    ) => Promise<FleetRuntimeAppNodeRow | null>
}

/** Drizzle reads for the fleet domain app routes, keyed by the asserted node id. */
export class FleetRuntimeAppRepository extends Context.Service<
    FleetRuntimeAppRepository,
    FleetRuntimeAppRepositoryShape
>()('fleet/RuntimeAppRepository') {
    static readonly live = class FleetRuntimeAppRepositoryImpl implements FleetRuntimeAppRepositoryShape {
        constructor(
            private readonly databaseService: GlobalDatabaseServiceShape
        ) {}

        async node(
            claims: WorkloadAssertionClaims
        ): Promise<FleetRuntimeAppNodeRow | null> {
            const rows = await this.databaseService.db
                .select({
                    id: clusterNodes.id,
                    nodeId: clusterNodes.nodeId,
                })
                .from(clusterNodes)
                .where(eq(clusterNodes.nodeId, claims.node))
                .limit(1)
            return rows[0] ?? null
        }
    }
}
