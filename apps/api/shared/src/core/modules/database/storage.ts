import { Context, Effect } from 'effect'

import { domainError } from '@n0safe-labs/effect-core'

import type { GlobalDatabase } from './global/global-database/global-database.service'

/** The `{ db }` shape every repository sees: the global Drizzle handle, nothing else. */
export type DatabaseShape = { readonly db: GlobalDatabase }

/** The platform database as an Effect port. Bound to the container's `GlobalDatabaseService` by the module that needs it. */
export class DatabasePort extends Context.Service<
    DatabasePort,
    DatabaseShape
>()('shared/DatabasePort') {}

/**
 * The BACKGROUND database as an Effect port.
 *
 * Pollers and refreshers (outbox, role catalogue) bind this one instead of `DatabasePort`: it resolves to the small
 * background pool, so a slow retry or a snapshot read never borrows one of the request-serving connections. Repositories
 * are agnostic — both ports have the same `{ db }` shape.
 */
export class BackgroundDatabasePort extends Context.Service<
    BackgroundDatabasePort,
    { readonly db: GlobalDatabase }
>()('shared/BackgroundDatabasePort') {}

/** The database failed; the cause stays server-side. */
export class StorageFailure extends domainError(
    'StorageFailure',
    'dependency_missing'
)() {
    override publicMessage() {
        return 'The store is unavailable.'
    }
}

/** Run one Promise-based query; any rejection is a `StorageFailure`. */
export function storage<A>(
    database: { readonly db: GlobalDatabase },
    run: (db: GlobalDatabase) => Promise<A>
): Effect.Effect<A, StorageFailure> {
    return Effect.tryPromise({
        try: () => run(database.db),
        catch: (cause) => new StorageFailure({ cause }),
    })
}
