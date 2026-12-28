import { Effect } from 'effect'

import {
    DynamicDatabaseClient,
    POOL_SIZING,
    type PoolSizing,
} from '@deployer/shared/core/modules/database/global/global-database-clients'

/**
 * One Effect database over a test URL, closed on success, failure or interruption.
 * `sizing` defaults to `POOL_SIZING`; slow DDL/migration specs can override the
 * statement timeout without changing production pool settings.
 */
export const withEffectDatabase = <A, E>(
    label: string,
    url: string,
    run: (database: DynamicDatabaseClient) => Effect.Effect<A, E>,
    sizing: PoolSizing = POOL_SIZING
): Effect.Effect<A, E> =>
    Effect.acquireUseRelease(
        Effect.sync(
            () =>
                new DynamicDatabaseClient({
                    label,
                    sizing,
                    resolveUrl: () => url,
                })
        ),
        run,
        (client) => client.closeAll()
    )
