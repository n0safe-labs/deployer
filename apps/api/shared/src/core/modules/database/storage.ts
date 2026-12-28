import { EffectDrizzleQueryError } from 'drizzle-orm/effect-core'
import { Context, Effect } from 'effect'
import { isSqlError, type SqlError } from 'effect/sql/SqlError'

import type {
    GlobalDatabase,
    GlobalTransaction,
} from './global/global-database/global-database.service'
import { StorageFailure } from './storage-failure'

export { StorageFailure } from './storage-failure'

/** The `{ db }` shape every repository sees: the global Drizzle handle, nothing else. */
export type DatabaseShape = { readonly db: GlobalDatabase }

/** The platform database port's shape: the same `{ db }` shape as `DatabasePort`. */
export type PlatformDatabaseShape = DatabaseShape

/** The global database as an Effect port. Bound to the container's `GlobalDatabaseService` by the module that needs it. */
export class DatabasePort extends Context.Service<
    DatabasePort,
    DatabaseShape
>()('shared/DatabasePort') {}

/**
 * The PLATFORM database as an Effect port.
 *
 * Platform tables and their consumers bind this one: it always resolves to the dedicated
 * `platform_db` handle, never the global database.
 */
export class PlatformDatabasePort extends Context.Service<
    PlatformDatabasePort,
    PlatformDatabaseShape
>()('shared/PlatformDatabasePort') {}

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

const toStorageFailure = (cause: unknown): StorageFailure =>
    cause instanceof StorageFailure ? cause : new StorageFailure({ cause })

const isDatabaseError = (error: unknown): boolean =>
    error instanceof StorageFailure ||
    error instanceof EffectDrizzleQueryError ||
    isSqlError(error)

/** Run one Effect-based query; any failure is a `StorageFailure` preserving the original cause. */
export function storage<A, E = never, R = never>(
    database: { readonly db: GlobalDatabase },
    run: (db: GlobalDatabase) => Effect.Effect<A, E, R>
): Effect.Effect<A, StorageFailure, R> {
    return Effect.suspend((): Effect.Effect<A, StorageFailure, R> => {
        try {
            return run(database.db).pipe(
                Effect.mapError((error: unknown) => toStorageFailure(error))
            )
        } catch (cause) {
            return Effect.fail(toStorageFailure(cause))
        }
    })
}

/**
 * Run one transaction over the global database.
 *
 * The driver rolls back on failure or interruption. Only database errors are folded into
 * `StorageFailure`; typed domain failures from the callback are preserved as-is.
 */
export type DatabaseTransactionError<E> =
    | Exclude<E, EffectDrizzleQueryError | SqlError>
    | StorageFailure

export function databaseTransaction<A, E = never, R = never>(
    database: { readonly db: GlobalDatabase },
    run: (tx: GlobalTransaction) => Effect.Effect<A, E, R>
): Effect.Effect<A, DatabaseTransactionError<E>, R> {
    return Effect.suspend((): Effect.Effect<
        A,
        DatabaseTransactionError<E>,
        R
    > => {
        try {
            return database.db.transaction((tx) => run(tx)).pipe(
                Effect.mapError((error: unknown) =>
                    isDatabaseError(error)
                        ? toStorageFailure(error)
                        : (error as E)
                )
            ) as Effect.Effect<A, DatabaseTransactionError<E>, R>
        } catch (cause) {
            return Effect.fail(toStorageFailure(cause))
        }
    })
}
