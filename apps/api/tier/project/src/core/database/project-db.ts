import type { EffectDrizzleQueryError } from 'drizzle-orm/effect-core'
import { Context, Effect } from 'effect'
import type { SqlError } from 'effect/sql/SqlError'

import {
    DatabasePort,
    StorageFailure,
    databaseTransaction,
    storage,
    type DatabaseTransactionError,
} from '@deployer/shared/core/modules/database/storage'
import type {
    GlobalDatabase,
    GlobalTransaction,
} from '@deployer/shared/core/modules/database/global/global-database/global-database.service'

import {
    toFailure,
    type AttemptFailure,
} from '@project/modules/project/project-effects'

/**
 * The transaction the current fiber is running inside, if any.
 *
 * `projectTransaction` provides this ambient to its callback so every `projectStorage` call made
 * through that callback's Effect tree reuses the transaction's handle instead of borrowing another
 * pool connection.
 */
export const ActiveTransaction: Context.Reference<
    GlobalTransaction | undefined
> = Context.Reference<GlobalTransaction | undefined>(
    'project/Db/ActiveTransaction',
    {
        defaultValue: () => undefined,
    }
)

/** What a project database transaction can refuse with: typed domain failures plus `AttemptFailure`. */
export type ProjectTransactionError<E> =
    | Exclude<E, EffectDrizzleQueryError | SqlError>
    | AttemptFailure

/**
 * Run one Effect-based query against the project database.
 *
 * Inside `projectTransaction` this runs on the active transaction's handle, so it sees uncommitted
 * rows and participates in the same commit/rollback; outside one it runs on the pool from
 * `DatabasePort`. The callback uses the `db` query builders directly as Effects — no `await`,
 * promises or transaction plumbing. Storage failures are mapped through `toFailure`, so unique
 * violations become `ProjectConflict` and anything else is an infrastructure failure.
 */
export function projectStorage<A, E = never, R = never>(
    run: (db: GlobalDatabase) => Effect.Effect<A, E, R>
): Effect.Effect<A, AttemptFailure, R | DatabasePort> {
    return Effect.gen(function* () {
        const database = yield* DatabasePort
        const activeTx = yield* ActiveTransaction
        const query =
            activeTx !== undefined
                ? storage(
                      { db: activeTx as unknown as GlobalDatabase },
                      run
                  )
                : storage(database, run)
        return yield* query.pipe(
            Effect.mapError((error: StorageFailure) => toFailure(error))
        )
    })
}

/**
 * Run `run` in one database transaction on the project database.
 *
 * Commits when the callback succeeds, rolls back on failure or interruption. Typed domain failures
 * from the callback are preserved unchanged; database failures become project failures through
 * `toFailure` (unique violations become `ProjectConflict`). A nested call inside an active
 * transaction joins that handle as a savepoint instead of opening a new connection. The callback
 * receives the `tx` handle and uses its query builders directly as Effects — no `await` or
 * promises.
 */
export function projectTransaction<A, E = never, R = never>(
    run: (tx: GlobalTransaction) => Effect.Effect<A, E, R>
): Effect.Effect<A, ProjectTransactionError<E>, R | DatabasePort> {
    return Effect.gen(function* () {
        const database = yield* DatabasePort
        const outer = yield* ActiveTransaction
        const inTransaction = (tx: GlobalTransaction) =>
            run(tx).pipe(Effect.provideService(ActiveTransaction, tx))

        const transaction =
            outer !== undefined
                ? databaseTransaction(
                      { db: outer as unknown as GlobalDatabase },
                      inTransaction
                  )
                : databaseTransaction(database, inTransaction)

        return yield* transaction.pipe(
            Effect.mapError(
                (
                    error: DatabaseTransactionError<E>
                ): ProjectTransactionError<E> =>
                    error instanceof StorageFailure
                        ? toFailure(error)
                        : (error as Exclude<
                              E,
                              EffectDrizzleQueryError | SqlError
                          >)
            )
        )
    })
}
