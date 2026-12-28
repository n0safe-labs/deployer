import { Logger } from '@nestjs/common'
import { Effect } from 'effect'

import {
    writeNodeRecord,
    type NodeRecord,
    type NodeRecordConfig,
    type NodeRecordOptions,
} from '@deployer/shared/core/modules/mesh/services/node-record.client'
import { nodeRecordPatchFromRow } from '@deployer/shared/core/modules/node-state/agent-node-records'
import type { LocalNodeConfig } from '@deployer/shared/core/modules/node-state/local-node-config.service'
import type { SetupNodeConfigRepositoryShape } from '@deployer/shared/core/modules/setup/setup-node-config.repository'

export type SetupNodeConfigWriteAgent = (
    patch: Partial<NodeRecordConfig>,
    options: NodeRecordOptions
) => Effect.Effect<NodeRecord | null>

/**
 * Orchestrator-side implementation of the shared setup node-config seam.
 *
 * The local SQLite row is the setup author's source of truth (and what the
 * orchestrator itself reads), while the node agent writes the projection every
 * scheduled tier app reads. Both are updated on upsert; the admin write is a
 * full overwrite so remote-join fleet secrets and swarm grants replace any
 * earlier local values (the fill-only backfill would not).
 */
export class SetupNodeConfigWriter implements SetupNodeConfigRepositoryShape {
    private readonly logger = new Logger('SetupNodeConfigWriter')

    constructor(
        private readonly nodeConfig: Pick<
            LocalNodeConfig['Service'],
            'find' | 'upsert'
        >,
        private readonly writeAgent: SetupNodeConfigWriteAgent = writeNodeRecord
    ) {}

    find(): ReturnType<SetupNodeConfigRepositoryShape['find']> {
        return this.nodeConfig.find()
    }

    upsert(
        data: Parameters<SetupNodeConfigRepositoryShape['upsert']>[0]
    ): ReturnType<SetupNodeConfigRepositoryShape['upsert']> {
        return Effect.gen({ self: this }, function* () {
            const saved = yield* this.nodeConfig.upsert(data)

            // Best effort: the local row is already durable, and backfill retries
            // a missed agent write. Never log the row (secrets/DSN live there).
            const written = yield* this.writeAgent(
                nodeRecordPatchFromRow(saved),
                { door: 'admin' }
            ).pipe(Effect.catch(() => Effect.succeed(null)))
            if (written === null) {
                this.logger.warn(
                    'Node agent did not accept the node_config projection write; the local setup row is saved and backfill will retry'
                )
            }

            return saved
        })
    }
}
