import { Context, Effect } from 'effect'

import { healthInternalContract } from '@deployer/health-contracts'
import { healthInternalToken } from '@deployer/shared/core/authz/health-internal-token'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import { ServiceClients } from '@deployer/shared/server'

/** The newest stored probe of one service, as the catalog renders it. */
export type ServiceCatalogHealth = {
    readonly status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
    readonly checkedAt: Date
}

export type ServiceCatalogRepositoryShape = {
    /** One row per service from health, not N calls. */
    readonly healthOf: (
        serviceIds: readonly string[]
    ) => Effect.Effect<
        ReadonlyMap<string, ServiceCatalogHealth>,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
}

/**
 * The probe-store half of the catalog.
 *
 * `health_checks` is health's; asking it through `latest` is what keeps the catalog
 * from depending on a peer's columns. An unavailable peer is the repository's typed
 * failure; the catalog service folds it into `health: null` so the service rows
 * still render.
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
                if (serviceIds.length === 0) {
                    return new Map<string, ServiceCatalogHealth>()
                }

                const { rows } = yield* Effect.gen(function* () {
                    const token = yield* healthInternalToken({
                        source: 'svc-bff',
                    })
                    const clients = yield* ServiceClients
                    return yield* clients
                        .systemActorEffectFor(
                            'health',
                            healthInternalContract,
                            token
                        )
                        .latest({ serviceIds: [...serviceIds] })
                }).pipe(Effect.mapError((cause) => new StorageFailure({ cause })))

                // Health answers newest-first per service; the explicit comparison keeps
                // "latest" true even if that ordering ever changes.
                const latest = new Map<string, ServiceCatalogHealth>()
                for (const row of rows) {
                    const checkedAt = new Date(row.checkedAt)
                    const existing = latest.get(row.serviceId)
                    if (
                        existing === undefined ||
                        checkedAt.getTime() > existing.checkedAt.getTime()
                    ) {
                        latest.set(row.serviceId, {
                            status: row.status,
                            checkedAt,
                        })
                    }
                }
                return latest
            })
        }
    }
}
