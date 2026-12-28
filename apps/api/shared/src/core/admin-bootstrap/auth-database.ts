import {
    layer as pgClientLayer,
    PgClient as PgClientTag,
} from '@effect/sql-pg/PgClient'
import { eq } from 'drizzle-orm'
import * as PgDrizzle from 'drizzle-orm/effect-postgres'
import { Effect, Scope } from 'effect'
import * as Redacted from 'effect/Redacted'

import { user } from '@deployer/schema/global/identity/auth'

import {
    awaitableAuthDatabase,
    type AuthDatabase,
} from '../../config/auth/database'
import {
    globalRelations,
    type GlobalDatabase,
} from '../modules/database/global/global-database/global-database.service'

const asError = (cause: unknown): Error =>
    cause instanceof Error ? cause : new Error(String(cause))

/**
 * Open a scoped, single-connection Effect `PgClient`/Drizzle handle.
 *
 * `minConnections: 0` means nothing connects until a query is issued; the client closes when
 * the surrounding scope ends.
 */
const scopedPgDrizzle = (
    databaseUrl: string
): Effect.Effect<GlobalDatabase, Error, Scope.Scope> =>
    Effect.gen(function* () {
        const sqlClient = yield* PgClientTag
        return yield* PgDrizzle.makeWithDefaults({
            relations: globalRelations,
        }).pipe(Effect.provideService(PgClientTag, sqlClient))
    }).pipe(
        Effect.provide(
            pgClientLayer({
                url: Redacted.make(databaseUrl),
                maxConnections: 1,
                minConnections: 0,
            })
        ),
        Effect.mapError(asError)
    )

/**
 * Explicit Better Auth Promise-adapter boundary over `identity_db` (the service database that owns
 * the Better Auth/auth schema).
 *
 * Better Auth's drizzle adapter awaits Promise-based Drizzle builders, so this opens a scoped
 * single-connection Effect `PgClient` layer for the supplied `identity_db` URL, builds the Effect
 * Drizzle handle (`PgDrizzle` + `globalRelations`), and wraps it with `awaitableAuthDatabase`
 * before handing it to `use`. That facade is the only Better Auth Promise seam: every auth query
 * still runs through the Effect driver, and the client closes when the scoped effect finishes.
 */
export const withAuthDatabase = <A, E>(
    url: string,
    use: (db: AuthDatabase) => Effect.Effect<A, E>
): Effect.Effect<A, E | Error> =>
    Effect.scoped(
        Effect.flatMap(scopedPgDrizzle(url), (database) =>
            use(awaitableAuthDatabase(database))
        )
    )

/**
 * Look up an auth user id by email in `identity_db` through the Effect `PgClient`/Drizzle driver.
 *
 * Opens a scoped single-connection client (min 0, so nothing connects until this query is
 * needed) and closes it when the effect finishes.
 */
export const findAuthUserIdByEmail = (
    databaseUrl: string,
    email: string
): Effect.Effect<string | null, Error> =>
    Effect.scoped(
        Effect.gen(function* () {
            const db = yield* scopedPgDrizzle(databaseUrl)
            const rows = yield* db
                .select({ id: user.id })
                .from(user)
                .where(eq(user.email, email))
                .limit(1)
            return rows[0]?.id ?? null
        }).pipe(Effect.mapError(asError))
    )
