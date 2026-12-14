import { isRecord } from '@n0safe-labs/type-guards'

import {
    hasServiceMigrations,
    listServiceMigrations,
    serviceMigrationsDir,
} from '@deployer/schema'

import {
    applyGlobalMigrations,
    type GlobalMigrationOutcome,
} from './global-migrations'

import type { GlobalDatabase } from '../global/global-database/global-database.service'
import type { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator'
import type { Pool } from 'pg'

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

/** A service in `split` mode has no migration committed: its database would stay empty, so the boot must stop. */
export class ServiceMigrationsMissingError extends Error {
    constructor(readonly service: string) {
        super(
            `SERVICE_DB_MODE=split on "${service}" but packages/schema/migrations/services/${service} has no migration: its own database would stay empty`
        )
        this.name = 'ServiceMigrationsMissingError'
    }
}

/**
 * Runs `work` while holding a database-wide advisory lock, waiting for it if a peer holds it.
 *
 * A TRANSACTION-scoped lock (`pg_advisory_xact_lock`) on a dedicated connection: it is released by COMMIT or ROLLBACK, and
 * by the connection dying, so there is no unlock call that can fail and leave a session lock behind on a pooled connection.
 * `SET LOCAL lock_timeout` bounds the wait and also ends with the transaction, so it cannot leak into the pool either.
 * `work` itself runs on other connections: the dedicated one only holds the mutex.
 */
export async function withMigrationLock<T>(
    pool: Pick<Pool, 'connect'>,
    work: () => Promise<T>
): Promise<T> {
    const client = await pool.connect()
    try {
        await client.query('BEGIN')
        await client.query(
            `SET LOCAL lock_timeout = '${String(LOCK_WAIT_MS)}ms'`
        )
        await client.query('SELECT pg_advisory_xact_lock($1, $2)', [
            LOCK_CLASS,
            LOCK_OBJECT,
        ])
        const result = await work()
        await client.query('COMMIT')
        return result
    } catch (error: unknown) {
        await client.query('ROLLBACK').catch(() => undefined)
        throw error
    } finally {
        client.release()
    }
}

export type ApplyServiceMigrationsInput = {
    /** Which service's folder to apply (`migrations/services/<service>`). */
    readonly service: string
    /** The service's own database. */
    readonly db: GlobalDatabase
    /** The pool behind `db`, for the lock. */
    readonly pool: Pick<Pool, 'connect'>
    /** Injectable so a spec can drive the outcomes without a database. */
    readonly migrate?: typeof migratePg
}

/**
 * Applies the pending migrations of `service` to its own database, one replica at a time.
 *
 * Reuses `applyGlobalMigrations` for the apply and its SQLSTATE-based outcome, so a service is classified exactly like the
 * global set: `already-applied` only for the duplicate-object states, anything else is a typed failure that fails the boot.
 *
 * @throws {ServiceMigrationsMissingError} when the service has no committed migration. Silence would mean booting against an
 * empty database and failing later on the first query, with an error that points at the symptom.
 */
export async function applyServiceMigrations(
    input: ApplyServiceMigrationsInput
): Promise<GlobalMigrationOutcome> {
    if (!hasServiceMigrations(input.service)) {
        throw new ServiceMigrationsMissingError(input.service)
    }
    const migrationsFolder = serviceMigrationsDir(input.service)

    return withMigrationLock(input.pool, () =>
        applyGlobalMigrations(input.db, {
            migrationsFolder,
            label: `Service (${input.service})`,
            ...(input.migrate === undefined ? {} : { migrate: input.migrate }),
        })
    )
}

/**
 * How many migrations the database behind `pool` has recorded in drizzle's journal.
 *
 * ── WHY COUNT, NOT APPLY ────────────────────────────────────────────────────
 * The orchestrator is the single migrator in compose/swarm; a service must not run the same journal at boot and race it.
 * The service only looks at what is recorded, so a fresh database answers "0 applied" and the boot can fail with the
 * actionable message below instead of a driver error. A MISSING journal (`42P01`) means exactly that "never migrated yet":
 * it is a count of 0, not a failure — every other SQLSTATE is a real one and rethrows.
 */
export async function appliedServiceMigrations(
    pool: Pick<Pool, 'query'>
): Promise<number> {
    try {
        const result = await pool.query(
            'SELECT count(*)::int AS applied FROM drizzle.__drizzle_migrations'
        )
        const row: unknown = result.rows[0]
        const applied = isRecord(row) ? Number(row.applied) : Number.NaN
        return Number.isFinite(applied) ? applied : 0
    } catch (error: unknown) {
        // 42P01 = undefined_table: nothing was ever migrated here, which is 0 applied rather than a crash.
        if (isRecord(error) && error.code === '42P01') return 0
        throw error
    }
}

/**
 * How many migrations this process's database must have applied before it is READY, or `undefined` when no such rule applies.
 *
 * Only a service on its OWN database (`split`) has one: its folder is the whole schema, so "ready" means all of it is applied.
 * The shared database keeps the original "at least one applied" check, because it is migrated by the BFF, not by each service.
 */
export function expectedServiceMigrations(input: {
    readonly mode: 'shared' | 'split'
    readonly service: string | undefined
}): number | undefined {
    if (input.mode !== 'split' || input.service === undefined) return undefined
    return hasServiceMigrations(input.service)
        ? listServiceMigrations(input.service).length
        : undefined
}
