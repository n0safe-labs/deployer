import { Context, Effect } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import { hasServiceMigrations, listServiceMigrations } from '@deployer/schema'

import {
    ServiceMigrationsMissingError,
    appliedServiceMigrations,
    applyServiceMigrations,
    type ApplyServiceMigrationsInput,
} from '../migrations/service-migrations'

import type { GlobalMigrationOutcome } from '../migrations/global-migrations'
import type { GlobalDatabase } from './global-database/global-database.service'

export type ServiceMigrationBootstrapDeps = {
    /** `DB_SERVICE`: which service's folder to verify. Undefined on a platform-global process. */
    readonly service: string | undefined
    /** This process's own database. */
    readonly database: { readonly db: GlobalDatabase }
    /** `SERVICE_DB_MIGRATE_ON_BOOT`: the explicit standalone/dev opt-in that applies here instead of in the orchestrator. */
    readonly migrateOnBoot: boolean
    /** Injectable so a spec can drive the count without a database. */
    readonly applied?: () => Effect.Effect<number, unknown>
    /** Injectable so a spec can observe the call without a database. */
    readonly apply?: (
        input: ApplyServiceMigrationsInput
    ) => Effect.Effect<GlobalMigrationOutcome, unknown>
}

/**
 * Brings a service's own database to the current schema before it serves (database-per-service).
 *
 * ── WHY THE BOOT VERIFIES AND SOMEONE ELSE MIGRATES ─────────────────────────
 * In compose/swarm the ORCHESTRATOR is the single migrator for service databases. Every replica applying the same journal
 * at boot was a race: whichever won held the lock, the others waited, and a real failure surfaced as N processes failing
 * instead of one. So a service boot now FAILS CLOSED: it counts what the journal records against its own folder and
 * refuses to serve a database that is behind, rather than migrating it. `SERVICE_DB_MIGRATE_ON_BOOT=true` is the explicit
 * standalone/dev opt-in that applies here instead.
 *
 * Runs in `onModuleInit`, which FAILS THE BOOT: a service that cannot serve the current schema must not answer requests
 * against a half-built one. A service with no committed migration never boots: its database would stay empty. The
 * readiness check agrees — `MigrationsHealthIndicator` expects the same count (`expectedServiceMigrations`).
 *
 * A platform-global process (`DB_SERVICE` undefined: orchestrator control plane, jobs queue) owns no
 * service database, so it skips this.
 */
export class ServiceMigrationBootstrap extends Context.Service<
    ServiceMigrationBootstrap,
    ServiceLifecycleShape
>()('shared/ServiceMigrationBootstrap') {
    static readonly live = class ServiceMigrationBootstrapImpl implements ServiceLifecycleShape {
        constructor(private readonly deps: ServiceMigrationBootstrapDeps) {}

        onModuleInit(): Effect.Effect<void, unknown> {
            const { service, database, migrateOnBoot } = this.deps
            if (service === undefined) return Effect.void
            if (!hasServiceMigrations(service)) {
                return Effect.fail(new ServiceMigrationsMissingError(service))
            }

            if (migrateOnBoot) {
                const apply =
                    this.deps.apply ??
                    ((input: ApplyServiceMigrationsInput) =>
                        applyServiceMigrations(input))

                return apply({ service, db: database.db }).pipe(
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

            const applied =
                this.deps.applied ??
                (() => appliedServiceMigrations(database.db))
            const expected = listServiceMigrations(service).length

            return applied().pipe(
                Effect.flatMap((count) =>
                    count < expected
                        ? Effect.fail(
                              new Error(
                                  `${String(count)} of ${String(expected)} applied; the orchestrator owns service migrations (set SERVICE_DB_MIGRATE_ON_BOOT=true to apply at boot)`
                              )
                          )
                        : Effect.void
                ),
                Effect.tap(() =>
                    Effect.logInfo(
                        `✅ ${service} database: schema current (${String(expected)} migrations)`
                    )
                ),
                Effect.asVoid
            )
        }
    }
}
