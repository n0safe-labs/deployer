import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessSelf, procedure } from '@deployer/nest-effect'
import { groupAccessContract } from '@deployer/project-contracts'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import {
    actorFromContext,
    type AuthenticatedContext,
} from '@project/core/utils/actor.utils'

import { GroupAccessService } from '../services/group-access.service'

const RESOLVED_BY_TREE =
    "the group-grant service resolves the actor's effective group role from the server-stored group tree; " +
    'this route carries no project id for the project capability gate'

const callerId = ({ context }: { context: AuthenticatedContext }) =>
    context.auth.user.id

/**
 * Grants held on groups, their inheritance and the effective access view.
 *
 * The route has no project id and the gate is not a capability: the service reads the group's
 * stored ancestor chain, matches the actor's grants (and owned groups) there, and refuses below
 * `viewer`. Writes need `maintainer` and can never raise a grant above the actor's own role.
 */
@Controller()
export class GroupAccessController {
    @Implement(groupAccessContract.list)
    list() {
        return procedure(groupAccessContract.list)
            .use(requireAuth())
            .use(accessSelf(RESOLVED_BY_TREE, callerId))
            .effect(function* ({ context, input }) {
                const access = yield* GroupAccessService
                return yield* access.list(
                    actorFromContext(context),
                    input.params.groupId
                )
            })
    }

    @Implement(groupAccessContract.create)
    create() {
        return procedure(groupAccessContract.create)
            .use(requireAuth())
            .use(accessSelf(RESOLVED_BY_TREE, callerId))
            .effect(function* ({ context, input }) {
                const access = yield* GroupAccessService
                return yield* access.create(
                    actorFromContext(context),
                    input
                )
            })
    }

    @Implement(groupAccessContract.update)
    update() {
        return procedure(groupAccessContract.update)
            .use(requireAuth())
            .use(accessSelf(RESOLVED_BY_TREE, callerId))
            .effect(function* ({ context, input }) {
                const access = yield* GroupAccessService
                return yield* access.update(
                    actorFromContext(context),
                    input.params.grantId,
                    input.body ?? {}
                )
            })
    }

    @Implement(groupAccessContract.remove)
    remove() {
        return procedure(groupAccessContract.remove)
            .use(requireAuth())
            .use(accessSelf(RESOLVED_BY_TREE, callerId))
            .effect(function* ({ context, input }) {
                const access = yield* GroupAccessService
                return yield* access.remove(
                    actorFromContext(context),
                    input.params.grantId
                )
            })
    }

    @Implement(groupAccessContract.effective)
    effective() {
        return procedure(groupAccessContract.effective)
            .use(requireAuth())
            .use(accessSelf(RESOLVED_BY_TREE, callerId))
            .effect(function* ({ context, input }) {
                const access = yield* GroupAccessService
                // `actorFromContext` carries `context.auth.user.role`, so a role-subject
                // grant matches the caller's own session role.
                return yield* access.effective(
                    actorFromContext(context),
                    input.params.groupId,
                    input.query?.userId
                )
            })
    }
}
