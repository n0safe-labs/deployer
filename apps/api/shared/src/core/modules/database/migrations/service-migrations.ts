import { sql } from 'drizzle-orm'
import { Effect } from 'effect'

import { isRecord } from '@n0safe-labs/type-guards'

import {
    hasServiceMigrations,
    listServiceMigrations,
    serviceMigrationsDir,
} from '@deployer/schema'

import {
    applyGlobalMigrations,
    MigrationFailedError,
    sqlStateOf,
    type GlobalMigrationOutcome,
    type MigrationDatabase,
} from './global-migrations'

import type { GlobalDatabase } from '../global/global-database/global-database.service'
import type { EffectDrizzleQueryError } from 'drizzle-orm/effect-core'
import type { migrate as migrateEffect } from 'drizzle-orm/effect-postgres/migrator'
import type { SqlError } from 'effect/sql/SqlError'

/**
 * Applying a SERVICE's own migrations to its own database (database-per-service).
 *
 * ── WHY IT DOES NOT SHARE THE BOOT LOCK ─────────────────────────────────────
 * `BootstrapAdvisoryLockService` is a TRY lock: the replica that loses skips the boot work and starts. For migrations that is
 * wrong, because the loser would then serve against a schema the winner is still building. This lock WAITS: the loser blocks
 * until the winner commits, then finds every migration already applied and carries on. Advisory locks are per database, so
 * a service database gets its own without any naming scheme, and the key differs from the boot lock's (`0x00015eed`) so the
 * two never contend.
 */
const LOCK_CLASS = 0x0001_5eee
const LOCK_OBJECT = 1

/** How long a replica waits for a peer's migration before it gives up and fails the boot (ms). */
const LOCK_WAIT_MS = 120_000

/** A service database has no migration committed: it would stay empty, so the boot must stop. */
export class ServiceMigrationsMissingError extends Error {
    constructor(readonly service: string) {
        super(
            `Service "${service}" has no committed migration in packages/schema/migrations/services/${service}: its own database would stay empty`
        )
        this.name = 'ServiceMigrationsMissingError'
    }
}

/**
 * Runs `work` while holding a database-wide advisory lock, waiting for it if a peer holds it.
 *
 * A TRANSACTION-scoped lock (`pg_advisory_xact_lock`) inside the Effect SQL transaction: it is released by COMMIT or ROLLBACK,
 * and by the connection dying, so there is no unlock call that can fail and leave a session lock behind on a pooled connection.
 * `SET LOCAL lock_timeout` bounds the wait and also ends with the transaction, so it cannot leak into the pool either.
 * `work` runs ON THE TRANSACTION HANDLE so its DDL and journal writes commit or roll back atomically with the lock.
 */
export function withMigrationLock<T, E, R>(
    database: { readonly db: GlobalDatabase },
    work: (tx: MigrationDatabase) => Effect.Effect<T, E, R>
): Effect.Effect<T, E | SqlError | EffectDrizzleQueryError, R> {
    return database.db.transaction((tx) =>
        Effect.gen(function* () {
            yield* tx.execute(
                sql.raw(`SET LOCAL lock_timeout = '${String(LOCK_WAIT_MS)}ms'`)
            )
            yield* tx.execute(
                sql`SELECT pg_advisory_xact_lock(${LOCK_CLASS}, ${LOCK_OBJECT})`
            )
            return yield* work(tx)
        })
    )
}

export type ApplyServiceMigrationsInput = {
    /** Which service's folder to apply (`migrations/services/<service>`). */
    readonly service: string
    /** The service's own database. */
    readonly db: GlobalDatabase
    /** Injectable so a spec can drive the outcomes without a database. */
    readonly migrate?: typeof migrateEffect
}

/**
 * Applies the pending migrations of `service` to its own database, one replica at a time.
 *
 * Reuses `applyGlobalMigrations` for the apply and its SQLSTATE-based outcome, so a service is classified exactly like the
 * global set: `already-applied` only for the duplicate-object states, anything else is a typed failure that fails the boot.
 *
 * Fails with {@link ServiceMigrationsMissingError} when the service has no committed migration. Silence would mean booting against an
 * empty database and failing later on the first query, with an error that points at the symptom.
 */
export function applyServiceMigrations(
    input: ApplyServiceMigrationsInput
): Effect.Effect<
    GlobalMigrationOutcome,
    ServiceMigrationsMissingError | MigrationFailedError
> {
    if (!hasServiceMigrations(input.service)) {
        return Effect.fail(new ServiceMigrationsMissingError(input.service))
    }
    const migrationsFolder = serviceMigrationsDir(input.service)
    const label = `Service (${input.service})`

    return withMigrationLock({ db: input.db }, (tx) =>
        applyGlobalMigrations(tx, {
            migrationsFolder,
            label,
            ...(input.migrate === undefined ? {} : { migrate: input.migrate }),
        })
    ).pipe(
        Effect.catch((error: unknown) => {
            if (error instanceof MigrationFailedError) {
                return Effect.fail(error)
            }
            return Effect.fail(
                new MigrationFailedError(sqlStateOf(error), error, label)
            )
        })
    )
}

/**
 * How many migrations the database behind `db` has recorded in drizzle's journal.
 *
 * ── WHY COUNT, NOT APPLY ────────────────────────────────────────────────────
 * The orchestrator is the single migrator in compose/swarm; a service must not run the same journal at boot and race it.
 * The service only looks at what is recorded, so a fresh database answers "0 applied" and the boot can fail with the
 * actionable message below instead of a driver error. A MISSING journal (`42P01`) means exactly that "never migrated yet":
 * it is a count of 0, not a failure — every other SQLSTATE is a real one and rethrows.
 */
export function appliedServiceMigrations(
    db: GlobalDatabase
): Effect.Effect<number, unknown> {
    return Effect.gen(function* () {
        const rows = yield* db.execute<{ applied: unknown }>(
            sql`SELECT count(*)::int AS applied FROM drizzle.__drizzle_migrations`,
            'objects'
        )
        const row: unknown = rows[0]
        const applied = isRecord(row) ? Number(row.applied) : Number.NaN
        return Number.isFinite(applied) ? applied : 0
    }).pipe(
        Effect.catch((error: unknown) =>
            // 42P01 = undefined_table: nothing was ever migrated here, which is 0 applied rather than a crash.
            sqlStateOf(error) === '42P01'
                ? Effect.succeed(0)
                : Effect.fail(error)
        )
    )
}

/**
 * How many migrations this process's database must have applied before it is READY, or `undefined` when no such rule applies.
 *
 * Every service process owns its own database, so "ready" means all of its committed folder is applied. A platform-global
 * process with no `DB_SERVICE` (orchestrator control plane, jobs queue) has no service schema expectation, nor does a
 * service with no committed migrations.
 */
export function expectedServiceMigrations(input: {
    readonly service: string | undefined
}): number | undefined {
    if (input.service === undefined) return undefined
    return hasServiceMigrations(input.service)
        ? listServiceMigrations(input.service).length
        : undefined
}
