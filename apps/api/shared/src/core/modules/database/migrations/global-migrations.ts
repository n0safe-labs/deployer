import { sql } from 'drizzle-orm'
import { migrate as migrateEffect } from 'drizzle-orm/effect-postgres/migrator'
import { Cause, Effect } from 'effect'

import { AppError } from '@n0safe-labs/errors'
import { isRecord } from '@n0safe-labs/type-guards'

import { splitSqlStatements } from './sql-statements'

import type { EffectPgDatabase } from 'drizzle-orm/effect-postgres'

/**
 * The database handle a migration can run against: the global database or the
 * transaction handle opened around it. Both are an `EffectPgDatabase` at runtime.
 */
export type MigrationDatabase = EffectPgDatabase<any>

/** Raw SQL text of a `sql.raw(text)` statement, if the query is exactly that shape. */
const rawSqlText = (query: unknown): string | null => {
    if (typeof query !== 'object' || query === null) return null
    const chunks = (query as { readonly queryChunks?: unknown }).queryChunks
    if (!Array.isArray(chunks) || chunks.length !== 1) return null
    const chunk: unknown = chunks[0]
    if (typeof chunk !== 'object' || chunk === null) return null
    const value = (chunk as { readonly value?: unknown }).value
    return typeof value === 'string' ? value : null
}

type SplitStatementSource = {
    readonly execute: (query: unknown) => Effect.Effect<unknown, unknown>
    readonly transaction: (
        work: (tx: SplitStatementSource) => Effect.Effect<unknown, unknown>,
        config?: unknown
    ) => Effect.Effect<unknown, unknown>
}

/**
 * Wrap an execute/transaction surface so raw migration scripts containing multiple SQL
 * commands run one command per execute call. The node-postgres driver sends a
 * multi-command script in one simple-query round trip, but the Effect driver always uses
 * the extended protocol, which rejects `CREATE …; ALTER …;` with
 * `cannot insert multiple commands into a prepared statement`. Migration files without a
 * `--> statement-breakpoint` separator between commands are split here.
 */
const splitStatementsOn = <T extends SplitStatementSource>(target: T): T => {
    const originalExecute = target.execute.bind(target)
    const originalTransaction = target.transaction.bind(target)

    const wrapped: SplitStatementSource = {
        execute: (query: unknown) => {
            const text = rawSqlText(query)
            if (text !== null && text.includes(';')) {
                const parts = splitSqlStatements(text)
                if (parts.length > 1) {
                    return Effect.forEach(
                        parts,
                        (part) => originalExecute(sql.raw(part)),
                        { discard: true }
                    )
                }
            }
            return originalExecute(query)
        },
        transaction: (work, config) =>
            originalTransaction((tx) => work(splitStatementsOn(tx)), config),
    }

    return new Proxy(target, {
        get(obj, property, receiver) {
            if (property === 'execute') return wrapped.execute
            if (property === 'transaction') return wrapped.transaction
            const value = Reflect.get(obj, property, receiver)
            return typeof value === 'function' ? value.bind(obj) : value
        },
    })
}

/** Wrap a migration database/session so multi-statement migration scripts are split. */
const splitMultiStatementMigrations = (
    db: MigrationDatabase
): MigrationDatabase => {
    const source = (db as unknown as { readonly session?: unknown }).session
    if (
        typeof source !== 'object' ||
        source === null ||
        typeof (source as { readonly execute?: unknown }).execute !==
            'function' ||
        typeof (source as { readonly transaction?: unknown }).transaction !==
            'function'
    ) {
        return db
    }
    const session = splitStatementsOn(source as SplitStatementSource)
    return new Proxy(db, {
        get(target, property, receiver) {
            if (property === 'session') return session
            const value = Reflect.get(target, property, receiver)
            return typeof value === 'function' ? value.bind(target) : value
        },
    }) as MigrationDatabase
}


/**
 * What a migration run did.
 *
 * ── WHY THIS IS A VALUE AND NOT A LOG LINE ──────────────────────────────────
 * The boot path used to classify a migration error by SUBSTRING ("already",
 * "duplicate") on the error message and then swallow everything it did not
 * recognise as "non-fatal". Two failures came out of that:
 *
 *   - a genuinely failed migration (a missing column, a broken SQL statement)
 *     booted the platform against a schema nobody had verified;
 *   - the classification was text, so a driver message changing its wording
 *     silently flipped a fatal error to a warning.
 *
 * The outcome is now a returned value with two cases, and a real failure is a
 * typed error. `already-applied` is decided by Postgres SQLSTATE, which is part
 * of the protocol and does not move with the message.
 */
export type GlobalMigrationOutcome = 'applied' | 'already-applied'

/**
 * Postgres SQLSTATEs that mean "this migration's DDL is already in place".
 *
 * A migration journal (`__drizzle_migrations`) recorded a file as applied on a
 * previous boot, but the DDL ran outside it (a manual `db:push`, a restored
 * volume): re-running the file then fails on the duplicate object rather than
 * on anything the operator needs to fix. Any OTHER SQLSTATE is a real failure.
 */
const ALREADY_APPLIED_SQLSTATES: ReadonlySet<string> = new Set([
    '42P07', // duplicate_table
    '42701', // duplicate_column
    '42710', // duplicate_object (index, constraint, trigger, enum value…)
    '42723', // duplicate_function
    '42P06', // duplicate_schema
    '42P04', // duplicate_database
])

/** A migration that failed for a reason the schema is NOT already in place for. */
export class MigrationFailedError extends AppError {
    constructor(
        readonly sqlState: string | null,
        readonly cause: unknown,
        /** What was being migrated, for the message: `Global` (the default) or `Service (<name>)`. */
        label = 'Global'
    ) {
        const message = cause instanceof Error ? cause.message : String(cause)
        super(
            `${label} migrations failed${sqlState === null ? '' : ` (SQLSTATE ${sqlState})`}: ${message}`,
            'INTERNAL_ERROR',
            { sqlState, cause: message }
        )
        this.name = 'MigrationFailedError'
    }
}

/**
 * How far down a wrapped error's graph to look for the SQLSTATE.
 *
 * drizzle-orm 1.0's Effect driver wraps a query failure in `EffectDrizzleQueryError`,
 * whose `cause` is an Effect `Cause` holding a `SqlError`; the `SqlError`'s reason
 * holds the pg error fields (including `code`) in its `cause`. A bounded walk
 * keeps a hostile/cyclic graph from looping forever.
 */
const MAX_CAUSE_HOPS = 10

/** The SQLSTATE of a driver error, walking wrapped causes. Direct `code` wins. */
export function sqlStateOf(error: unknown): string | null {
    const seen = new Set<object>()
    const queue: Array<{ readonly value: unknown; readonly hops: number }> = [
        { value: error, hops: 0 },
    ]

    for (let head = 0; head < queue.length; head++) {
        const { value, hops } = queue[head]!
        if (!isRecord(value) || seen.has(value)) continue
        seen.add(value)

        if (typeof value.code === 'string') return value.code
        if (hops >= MAX_CAUSE_HOPS) continue

        const enqueue = (next: unknown) => {
            if (isRecord(next)) queue.push({ value: next, hops: hops + 1 })
        }

        if (Cause.isCause(value)) {
            for (const reason of value.reasons) {
                if (Cause.isFailReason(reason)) enqueue(reason.error)
                else if (Cause.isDieReason(reason)) enqueue(reason.defect)
            }
            continue
        }

        if ('cause' in value) enqueue(value.cause)
        if ('reason' in value) enqueue(value.reason)
    }

    return null
}

/**
 * Apply pending global migrations.
 *
 * Fails with {@link MigrationFailedError} on a real failure — the boot path is
 * expected to let it out so the process exits non-zero. `migrate` is injectable
 * only so a spec can drive both outcomes without a database.
 */
export function applyGlobalMigrations(
    db: MigrationDatabase,
    options: {
        migrationsFolder: string
        migrate?: typeof migrateEffect
        /** Names what is being migrated in a failure message; `applyServiceMigrations` passes the service. */
        label?: string
    }
): Effect.Effect<GlobalMigrationOutcome, MigrationFailedError> {
    const migrate = options.migrate ?? migrateEffect

    return Effect.gen(function* () {
        // `readMigrationFiles` runs synchronously inside `migrate()`, so a
        // missing/broken folder throws during construction rather than failing
        // the returned Effect. `Effect.try` turns that throw into a typed error
        // caught below like any other migration failure.
        const run = yield* Effect.try({
            try: () =>
                migrate(splitMultiStatementMigrations(db), {
                    migrationsFolder: options.migrationsFolder,
                }),
            catch: (error) => error,
        })
        yield* run
        return 'applied' as const
    }).pipe(
        Effect.catch((error: unknown) => {
            const sqlState = sqlStateOf(error)
            if (sqlState !== null && ALREADY_APPLIED_SQLSTATES.has(sqlState)) {
                return Effect.succeed<GlobalMigrationOutcome>('already-applied')
            }
            return Effect.fail(
                new MigrationFailedError(sqlState, error, options.label)
            )
        })
    )
}
