import { Context, Effect } from 'effect'

import type { ScrapeResolution } from '@deployer/capabilities'
import { scrapeDescriptor } from '@deployer/capabilities'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { attempt } from '@deployer/shared/core/utils/effects'

import { RuntimeNotFound } from '../../../core/runtime.errors'
import { DeploymentRepositoryPort } from '../../deployment/ports/deployment.ports'

/** Anyone who may read the service may see its scrape descriptor. */
const READ_ROLES = ['owner', 'maintainer', 'deployer', 'member'] as const

type Requirements =
    DeploymentRepositoryPort | ProjectAccessService | ProjectAccessRepository

export type ObservabilityScrapeServiceShape = {
    /**
     * The saved service's scrape descriptor, or the reason it cannot be scraped.
     *
     * Membership is asserted before the settings are read, so a caller outside the
     * project cannot probe which ports a service has.
     */
    readonly resolve: (input: {
        readonly serviceId: string
        readonly requesterId: string
    }) => Effect.Effect<ScrapeResolution, unknown, Requirements>
}

export class ObservabilityScrapeService extends Context.Service<
    ObservabilityScrapeService,
    ObservabilityScrapeServiceShape
>()('runtime/ObservabilityScrapeService') {
    static readonly live = class ObservabilityScrapeServiceImpl implements ObservabilityScrapeServiceShape {
        resolve(
            input: Parameters<ObservabilityScrapeServiceShape['resolve']>[0]
        ): ReturnType<ObservabilityScrapeServiceShape['resolve']> {
            return Effect.gen(function* () {
                const repository = yield* DeploymentRepositoryPort
                const access = yield* ProjectAccessService

                const projectId = yield* attempt(() =>
                    repository.getServiceProjectId(input.serviceId)
                )
                if (projectId === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Service '${input.serviceId}' not found`,
                    })
                }
                yield* access.assertProjectAccess(
                    projectId,
                    input.requesterId,
                    READ_ROLES
                )

                const seed = yield* attempt(() =>
                    repository.getRuntimeConfigurationSeed(input.serviceId)
                )
                if (seed === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Service '${input.serviceId}' not found`,
                    })
                }

                return scrapeDescriptor(seed.settings ?? {}, {
                    serviceId: input.serviceId,
                    projectId: seed.projectId,
                })
            })
        }
    }
}
