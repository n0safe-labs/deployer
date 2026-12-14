import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import {
    appliedServiceMigrations,
    applyServiceMigrations,
    expectedServiceMigrations,
    type ApplyServiceMigrationsInput,
} from '../migrations/service-migrations'

import type { GlobalMigrationOutcome } from '../migrations/global-migrations'
import type { GlobalDatabase } from './global-database/global-database.service'
import type { Pool } from 'pg'

export type ServiceMigrationBootstrapDeps = {
    /** `SERVICE_DB_MODE`: only `split` migrates; `shared` leaves it to the BFF, exactly as before. */
    readonly mode: 'shared' | 'split'
    /** `DB_SERVICE`: which service's folder to apply. */
    readonly service: string | undefined
    /** This process's own database. */
    readonly database: { readonly db: GlobalDatabase }
    /** The pool behind it, for the lock. */
    readonly pool: Pool
    readonly migrateOnBoot?: boolean
    /** Injectable so a spec can observe the call without a database. */
    readonly apply?: (
        input: ApplyServiceMigrationsInput
    ) => Promise<GlobalMigrationOutcome>
}

/**
 * The boot-time schema gate of a service's own database (database-per-service).
 *
 * The ORCHESTRATOR is the single migrator; by default this only VERIFIES that the service's journal records every migration
 * of its folder and FAILS THE BOOT when it does not, so a replica never serves against a half-built schema. The readiness
 * check agrees (`MigrationsHealthIndicator` with an expected count). `SERVICE_DB_MIGRATE_ON_BOOT=true` is the standalone/dev
 * opt-in that applies here instead.
 *
 * In `shared` mode (the default) it does nothing, so no existing deployment changes behaviour.
 */
export class ServiceMigrationBootstrap extends Context.Service<
    ServiceMigrationBootstrap,
    ServiceLifecycleShape
>()('shared/ServiceMigrationBootstrap') {
    static readonly live = class ServiceMigrationBootstrapImpl implements ServiceLifecycleShape {
        constructor(private readonly deps: ServiceMigrationBootstrapDeps) {}

        onModuleInit(): Effect.Effect<void, unknown> {
            const { mode, service, database, pool, migrateOnBoot } = this.deps
            if (mode !== 'split') return Effect.void
            if (service === undefined) {
                return Effect.fail(
                    new Error(
                        'SERVICE_DB_MODE=split needs DB_SERVICE: which service migrates its own database'
                    )
                )
            }
            const apply = this.deps.apply ?? applyServiceMigrations

            if (migrateOnBoot === true) {
                return Effect.tryPromise(() =>
                    apply({ service, db: database.db, pool })
                ).pipe(
                    Effect.tap((outcome) =>
                        Effect.logInfo(
                            outcome === 'already-applied'
                                ? `✅ ${service} database: schema already current`
                                : `✅ ${service} database: migrations applied`
                        )
                    ),
                    Effect.asVoid
                )
            }

            // The orchestrator is the single migrator; the boot only verifies the journal and fails closed, so a replica
            // never serves against a half-built schema.
            const expected = expectedServiceMigrations({ mode, service }) ?? 0
            return Effect.tryPromise(() => appliedServiceMigrations(pool)).pipe(
                Effect.flatMap((applied) => {
                    if (applied >= expected) {
                        return Effect.logInfo(
                            `✅ ${service} database: schema verified (${String(applied)}/${String(expected)} migrations applied)`
                        )
                    }
                    return Effect.fail(
                        new Error(
                            `SERVICE_DB_MODE=split on "${service}" but its database has ${String(applied)}/${String(expected)} migrations applied: the orchestrator has not migrated it yet, or set SERVICE_DB_MIGRATE_ON_BOOT=true`
                        )
                    )
                })
            )
        }
    }
}
