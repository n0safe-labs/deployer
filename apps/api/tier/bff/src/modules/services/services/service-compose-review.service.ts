import { Context, Effect } from 'effect'

import type {
    ComposeReviewApplyInput,
    ComposeReviewPlanInput,
} from '@deployer/project-contracts'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { ProjectServiceNotFoundError } from '../../projects/projects.errors'
import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'

/**
 * The console's compose-review surface, delegated to the project service.
 *
 * The project tier owns the review row and the baseline; the BFF only resolves
 * the project behind a service id and forwards the caller's credentials. The
 * runtime queue worker enforces the accepted row at execution time.
 */
class ServiceComposeReviewServiceImpl {
    private resolve(serviceId: string) {
        return Effect.gen(function* () {
            const reads = yield* ScreenReadService
            const service = yield* reads.findService(serviceId)
            if (service === null) {
                return yield* new ProjectServiceNotFoundError({
                    projectId: '',
                    serviceId,
                })
            }
            return service
        })
    }

    private projectClient() {
        return Effect.gen(function* () {
            const projects = yield* ProjectReadsPort
            return projects.effect
        })
    }

    get(serviceId: string) {
        return Effect.gen({ self: this }, function* () {
            const service = yield* this.resolve(serviceId)
            const project = yield* this.projectClient()
            return yield* project.manifest.composeReview.get({
                params: {
                    id: service.projectId,
                    projectId: service.projectId,
                    serviceId,
                },
            })
        })
    }

    plan(serviceId: string, body: unknown) {
        return Effect.gen({ self: this }, function* () {
            const service = yield* this.resolve(serviceId)
            const project = yield* this.projectClient()
            return yield* project.manifest.composeReview.plan({
                params: {
                    projectId: service.projectId,
                    serviceId,
                },
                body: body as ComposeReviewPlanInput,
            })
        })
    }

    apply(serviceId: string, body: unknown) {
        return Effect.gen({ self: this }, function* () {
            const service = yield* this.resolve(serviceId)
            const project = yield* this.projectClient()
            return yield* project.manifest.composeReview.apply({
                params: {
                    projectId: service.projectId,
                    serviceId,
                },
                body: body as ComposeReviewApplyInput,
            })
        })
    }
}

export type ServiceComposeReviewShape = ServiceComposeReviewServiceImpl

export class ServiceComposeReviewService extends Context.Service<
    ServiceComposeReviewService,
    ServiceComposeReviewShape
>()('bff/ServiceComposeReviewService') {
    static readonly live = ServiceComposeReviewServiceImpl
}
