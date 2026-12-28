import { Context, Effect } from 'effect'

import { indicatorFor, type HealthIndicatorShape } from './indicator-result'

import type { IndicatorResult } from '../types'

/** The full PgClient service shape (`PgClient` + `SqlClient`). */
type PgClientShape = Context.Service.Shape<
    typeof import('@effect/sql-pg/PgClient').PgClient
>

/** The journal table drizzle writes when it applies a migration. */
const MIGRATION_JOURNAL = 'drizzle.__drizzle_migrations'

/**
 * The schema check — proves a deployment has actually run here.
 *
 * ── THE FAILURE THIS CATCHES THAT REACHABILITY CANNOT ───────────────────────
 * A freshly initialised Postgres accepts EVERY connection and fails every real
 * query with `relation "projects" does not exist`. A connection-only check calls
 * that database healthy, and the platform's first user request discovers the
 * truth. So this asserts the two facts that mean "someone set this up":
 *
 *   - the drizzle journal table exists;
 *   - it records at least one applied migration.
 *
 * It reports the COUNT, which is the useful number: an operator comparing two
 * environments can see they are at different migration levels, which is a real
 * class of bug this platform has hit (a node migrated while another was not).
 */
export class MigrationsHealthIndicator extends Context.Service<
    MigrationsHealthIndicator,
    HealthIndicatorShape
>()('shared/health/MigrationsHealthIndicator') {
    static readonly NAME = 'migrations'

    static readonly live = class MigrationsHealthIndicatorImpl implements HealthIndicatorShape {
        /** The Effect `PgClient`, NOT `GLOBAL_DATABASE_CONNECTION` (the drizzle handle): `check()` runs a bare statement. */
        constructor(
            private readonly client?: PgClientShape | null | undefined,
            /**
             * How many migrations this database must have applied to be ready. Set for a service on its OWN database
             * (database-per-service), where "at least one" is too weak: it would call the service ready halfway through its
             * migrations. Unset for a platform-global process (no service expectation) and keeps the original "at least
             * one applied" rule.
             */
            private readonly expectedMigrations?: number
        ) {}

        check(): Effect.Effect<IndicatorResult> {
            const name = MigrationsHealthIndicator.NAME
            const client = this.client
            const expected = this.expectedMigrations
            return Effect.gen(function* () {
                const check = indicatorFor(name)

                if (client === undefined || client === null) {
                    return check.down({
                        message: 'no database pool is bound to this service',
                        hint: "declare DatabaseModule in the service's root module",
                    })
                }

                const started = Date.now()
                const outcome = yield* Effect.result(
                    client.queryTextValues(
                        `SELECT count(*)::int AS applied, max(created_at)::text AS latest FROM ${MIGRATION_JOURNAL}`
                    )
                )

                if (outcome._tag === 'Failure') {
                    const cause: unknown = outcome.failure
                    const message =
                        cause instanceof Error ? cause.message : String(cause)
                    // The most common cause by far is that the journal table does not
                    // exist yet, which reads as a cryptic Postgres error. Say it plainly.
                    const hint = /does not exist/i.test(message)
                        ? `the migration journal (${MIGRATION_JOURNAL}) is absent — this database has never been migrated`
                        : undefined
                    return check.down({
                        message,
                        ...(hint === undefined ? {} : { hint }),
                        latencyMs: Date.now() - started,
                    })
                }

                const values = outcome.success.values[0]
                const appliedText = values?.[0]
                const latest = values?.[1] ?? null

                // `queryTextValues` returns raw server text; parse the count before trusting it.
                const applied =
                    appliedText === undefined || appliedText === null
                        ? 0
                        : Number(appliedText)
                const latencyMs = Date.now() - started

                if (!Number.isFinite(applied) || applied === 0) {
                    return check.down({
                        message:
                            'no migrations have been applied to this database',
                        hint: 'run `deployer start`, or the migrate command, before serving',
                        latencyMs,
                    })
                }

                if (expected !== undefined && applied < expected) {
                    return check.down({
                        message: `${String(expected - applied)} migration(s) still pending (${String(applied)} of ${String(expected)} applied)`,
                        hint: 'the orchestrator migrates this database: wait for it, or read its log if it stays down',
                        latencyMs,
                    })
                }

                return check.up({
                    applied,
                    ...(expected === undefined ? {} : { expected }),
                    latest,
                    latencyMs,
                })
            })
        }
    }
}
