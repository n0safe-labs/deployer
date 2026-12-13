import { Context, Effect } from 'effect'

import type { ServiceCatalog } from '@deployer/bff-contracts'
import type { ServiceCatalogQuery } from '@deployer/project-contracts'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { ServiceCatalogRepository } from '../repositories/service-catalog.repository'

/**
 * The catalog read the services table renders.
 *
 * The project tier owns the service identity, ownership and dependency counts; the
 * probe store is fleet's and this tier already reads it for the Health tab. Keeping
 * the join here is what lets the service table show a health column without teaching
 * the project service about fleet's tables.
 *
 * A failed probe read does not fail the whole catalog: the rows still carry their
 * identity and ownership, `health` stays null and `healthChecked` says false so the
 * screen writes "not checked" rather than "never probed".
 */
class ServiceCatalogServiceImpl {
    read(query: ServiceCatalogQuery) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectReadsPort
            const repository = yield* ServiceCatalogRepository
            const page = yield* projects.effect.service.catalog({ query })
            if (page.items.length === 0) {
                return { items: [], total: page.total } satisfies ServiceCatalog
            }
            const probes = yield* repository
                .healthOf(page.items.map((service) => service.id))
                .pipe(
                    Effect.match({
                        onFailure: () => null,
                        onSuccess: (map) => map,
                    })
                )
            const healthChecked = probes !== null
            return {
                items: page.items.map((service) => {
                    const probe = probes?.get(service.id)
                    return {
                        ...service,
                        health:
                            probe === undefined
                                ? null
                                : {
                                      status: probe.status,
                                      checkedAt: probe.checkedAt.toISOString(),
                                  },
                        healthChecked,
                    }
                }),
                total: page.total,
            } satisfies ServiceCatalog
        })
    }
}

export type ServiceCatalogServiceShape = ServiceCatalogServiceImpl

export class ServiceCatalogService extends Context.Service<
    ServiceCatalogService,
    ServiceCatalogServiceShape
>()('bff/ServiceCatalogService') {
    static readonly live = ServiceCatalogServiceImpl
}
