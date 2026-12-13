import { Context, Effect } from 'effect'

import type { ServiceList } from '@deployer/bff-contracts'
import type { ServiceListInput } from '@deployer/project-contracts'

import { latestPerService } from '../../projects/projects.mappers'
import { ProjectsReadService } from '../../projects/services/projects-read.service'
import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'

/** One page of releases wide enough to find each service's newest on the same page. */
const RELEASE_WINDOW = 100

/**
 * The services table's read.
 *
 * The project service owns the service rows, its filter grammar and the caller's project scope;
 * it does not know the runtime's deployments. This joins the newest release of the rows on the
 * page so the Release and Last deploy columns stay truthful instead of always reading null.
 *
 * The join is deliberately optional: a failed release read leaves `latestRelease` null and the
 * page still answers. The per-row `services.get` facts correct the rows on screen, so a failed
 * join reads as "not checked", never as "no release yet".
 */
class ServiceListServiceImpl {
    list(query: ServiceListInput) {
        return Effect.gen({ self: this }, function* () {
            const projects = yield* ProjectsReadService
            const reads = yield* ScreenReadService
            const page = yield* projects.listServices(query)
            if (page.data.length === 0) return page

            const releases = yield* reads
                .listDeployments({
                    limit: RELEASE_WINDOW,
                    offset: 0,
                    filter: {
                        serviceId: {
                            operator: 'in' as const,
                            value: page.data.map((service) => service.id),
                        },
                    },
                })
                .pipe(
                    Effect.match({
                        onFailure: () => null,
                        onSuccess: (result) => result,
                    })
                )
            const latest = latestPerService(releases?.data ?? [])
            return {
                data: page.data.map((service) => ({
                    ...service,
                    latestRelease: latest.get(service.id) ?? null,
                })),
                meta: page.meta,
            } satisfies ServiceList
        })
    }
}

export type ServiceListServiceShape = ServiceListServiceImpl

export class ServiceListService extends Context.Service<
    ServiceListService,
    ServiceListServiceShape
>()('bff/ServiceListService') {
    static readonly live = ServiceListServiceImpl
}
