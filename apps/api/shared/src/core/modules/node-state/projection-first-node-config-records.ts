import { Effect } from 'effect'

import type {
    LocalDatabaseError,
    NodeConfigRecordStore,
    NodeConfigRow,
} from '@deployer/node-state'

import type { NodeSecretsProjectionReader } from './node-secrets-projection'

/**
 * `prefer` read order: the projection file first, then the agent, then the repository's local SQLite
 * fallback. A missing projection (ENOENT) falls through; an invalid projection or lower generation
 * fails closed because the reader fails instead of answering null.
 *
 * Writes never target the projection: they delegate to the existing agent/local write path.
 */
export class ProjectionFirstNodeConfigRecords implements NodeConfigRecordStore {
    constructor(
        private readonly projection: NodeSecretsProjectionReader,
        private readonly fallback: NodeConfigRecordStore
    ) {}

    read(): Effect.Effect<NodeConfigRow | null, LocalDatabaseError> {
        return this.projection
            .read()
            .pipe(
                Effect.flatMap((result) =>
                    result.kind === 'found'
                        ? Effect.succeed(result.row)
                        : this.fallback.read()
                )
            )
    }

    write(
        row: Parameters<NodeConfigRecordStore['write']>[0]
    ): Effect.Effect<NodeConfigRow | null> {
        return this.fallback.write(row)
    }
}
