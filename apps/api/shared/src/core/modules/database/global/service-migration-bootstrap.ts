import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'

import {
    applyServiceMigrations,
    type ApplyServiceMigrationsInput,
} from '../migrations/service-migrations'

import type { GlobalMigrationOutcome } from '../migrations/global-migrations'
import type { GlobalDatabase } from './global-database.service'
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
    /** Injectable so a spec can observe the call without a database. */
    readonly apply?: (
        input: ApplyServiceMigrationsInput
    ) => Promise<GlobalMigrationOutcome>
}

/**
 * Applies a service's own migrations before it serves (database-per-service).
 *
 * Runs in `onModuleInit`, which FAILS THE BOOT: a service that cannot bring its own database to the current schema must not
 * start and answer requests against a half-built one. The readiness check agrees: it stays down until every migration of the
 * service's folder is applied (`MigrationsHealthIndicator` with an expected count).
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
            const { mode, service, database, pool } = this.deps
            if (mode !== 'split') return Effect.void
            if (service === undefined) {
                return Effect.fail(
                    new Error(
                        'SERVICE_DB_MODE=split needs DB_SERVICE: which service migrates its own database'
                    )
                )
            }
            const apply = this.deps.apply ?? applyServiceMigrations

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
    }
}
