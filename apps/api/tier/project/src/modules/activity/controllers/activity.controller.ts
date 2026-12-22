import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    accessDelegated,
    accessRequired,
    accessSelf,
    procedure,
} from '@deployer/nest-effect'
import { activityContract } from '@deployer/project-contracts/modules/activity/index'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares'
import { actorFromContext } from '@deployer/shared/core/utils/actor.utils'

import { Project } from '@project/core/access/project.resources'

import { ActivityRecorder } from '../services/activity-recorder.service'
import { ActivityService } from '../services/activity.service'

const SELF_REASON =
    'a watch list is the caller own subscriptions, derived from the session and never supplied as input'

/**
 * The per-project activity feed and the caller's watches (D05).
 *
 * Access, one declaration per procedure:
 * - `list`/`watches.watch` carry their `projectId` in the input, so the gate
 *   is `accessRequired(Project.can('read'))` on it; the service re-proves it
 *   (and, for a watch, turns an invisible target into `WATCH_NOT_VISIBLE`).
 * - `watches.list`/`unwatch` name no other user: `accessSelf` on the session.
 * - `record` is the internal writer door: a peer service vouches with a
 *   signed system-actor claim addressed to this tier (the
 *   `rotateScheduled` precedent), and the tier stamps the tenant from the
 *   project row. There is no browser path to it — the BFF contract has no
 *   `record` procedure.
 */
@Controller()
export class ActivityController {
    @Implement(activityContract.list)
    list() {
        return procedure(activityContract.list)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.query.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const activity = yield* ActivityService
                return yield* activity.list(
                    input.query,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(activityContract.record)
    record() {
        return procedure(activityContract.record)
            .use(requireSystemActor('project'))
            .use(
                accessDelegated(
                    'the peer signs the system-actor claim that authenticates this call; the project tier stamps organizationId from the project row and owns the write'
                )
            )
            .effect(function* ({ input }) {
                const recorder = yield* ActivityRecorder
                return yield* recorder.record(input)
            })
    }

    @Implement(activityContract.watches.list)
    watchesList() {
        return procedure(activityContract.watches.list)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input, context }) {
                const activity = yield* ActivityService
                return yield* activity.watchesList(
                    input.query ?? {},
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(activityContract.watches.watch)
    watchesWatch() {
        return procedure(activityContract.watches.watch)
            .use(requireAuth())
            .use(
                accessRequired(({ input }) =>
                    Project.can('read').on(input.projectId)
                )
            )
            .effect(function* ({ input, context }) {
                const activity = yield* ActivityService
                return yield* activity.watch(
                    input,
                    actorFromContext(context).userId
                )
            })
    }

    @Implement(activityContract.watches.unwatch)
    watchesUnwatch() {
        return procedure(activityContract.watches.unwatch)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ input, context }) {
                const activity = yield* ActivityService
                return yield* activity.unwatch(
                    input,
                    actorFromContext(context).userId
                )
            })
    }
}
