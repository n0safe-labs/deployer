import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    accessDeferred,
    accessRequired,
    procedure,
} from '@deployer/nest-effect'
import { serviceContract } from '@deployer/project-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'
import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { Service } from '@project/core/access/project.resources'

import { ServiceService } from '../services/service/service.service'

/**
 * H07: server-persisted service drafts. Every procedure binds the owned
 * project contract; tenant/access rules live in ServiceService and the
 * controller only forwards the authenticated actor.
 */
@Controller()
export class ServiceDraftsController {
    @Implement(serviceContract.drafts.list)
    list() {
        return procedure(serviceContract.drafts.list)
            .use(requireAuth())
            .use(
                accessDeferred(
                    "the draft page is narrowed to the caller's projects in SQL"
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.listDrafts(
                    input.query,
                    actorFromContext(context)
                )
            })
    }

    @Implement(serviceContract.drafts.update)
    update() {
        return procedure(serviceContract.drafts.update)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.params.draftId)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.updateDraft(
                    input.params.draftId,
                    input.body,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.drafts.publish)
    publish() {
        return procedure(serviceContract.drafts.publish)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.params.draftId)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.publishDraft(
                    input.params.draftId,
                    input.body.expectedRevision,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.drafts.discard)
    discard() {
        return procedure(serviceContract.drafts.discard)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.params.draftId)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.discardDraft(
                    input.params.draftId,
                    input.query.expectedRevision,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(serviceContract.drafts.adoptLegacy)
    adoptLegacy() {
        return procedure(serviceContract.drafts.adoptLegacy)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Service.can('update').on(input.serviceId)
                )
            )
            .effect(function* ({ input, context }) {
                const services = yield* ServiceService
                return yield* services.adoptLegacyDraft(
                    input,
                    actorFromContext(context).userId
                )
            })
    }
}
