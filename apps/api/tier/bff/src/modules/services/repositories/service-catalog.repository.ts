import { desc, inArray } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { healthChecks } from '@deployer/nest-schema/global/health/health'
import {
    DatabasePort,
    storage,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'

/** The newest stored probe of one service, as the catalog renders it. */
export type ServiceCatalogHealth = {
    readonly status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
    readonly checkedAt: Date
}

export type ServiceCatalogRepositoryShape = {
    /** `DISTINCT ON (service_id)` so the read is one row per service, not N calls. */
    readonly healthOf: (
        serviceIds: readonly string[]
    ) => Effect.Effect<
        ReadonlyMap<string, ServiceCatalogHealth>,
        StorageFailure,
        DatabasePort
    >
}

/**
 * The probe-store half of the catalog.
 *
 * `health_checks` is owned by fleet and readable by this tier (the Health tab
 * already reads it). An unavailable store is the repository's typed failure; the
 * catalog service folds it into `health: null` so the service rows still render.
 */
export class ServiceCatalogRepository extends Context.Service<
    ServiceCatalogRepository,
    ServiceCatalogRepositoryShape
>()('bff/ServiceCatalogRepository') {
    static readonly live = class ServiceCatalogRepositoryImpl implements ServiceCatalogRepositoryShape {
        healthOf(
            serviceIds: readonly string[]
        ): ReturnType<ServiceCatalogRepositoryShape['healthOf']> {
            return Effect.gen(function* () {
                const database = yield* DatabasePort
                const rows = yield* storage(database, async (db) =>
                    db
                        .selectDistinctOn([healthChecks.serviceId], {
                            serviceId: healthChecks.serviceId,
                            status: healthChecks.status,
                            checkedAt: healthChecks.checkedAt,
                        })
                        .from(healthChecks)
                        .where(inArray(healthChecks.serviceId, [...serviceIds]))
                        .orderBy(
                            healthChecks.serviceId,
                            desc(healthChecks.checkedAt)
                        )
                )
                return new Map(
                    rows.map((row) => [
                        row.serviceId,
                        {
                            status: row.status,
                            checkedAt: row.checkedAt,
                        },
                    ])
                )
            })
        }
    }
}
