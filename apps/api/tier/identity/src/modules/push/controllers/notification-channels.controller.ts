import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { pushContract } from '@deployer/identity-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { NotificationChannelsService } from '@deployer/shared/core/modules/notifications/index'

import { Push } from '../access/push.resource'

/**
 * Notification channel configuration (`OBS-013`).
 *
 * ── WHY THIS RIDES THE PUSH NAMESPACE ───────────────────────────────────────
 * Channels and devices are the same capability from two ends: where a notification
 * goes, and who receives it. A new top-level namespace would need a second generated
 * delegation controller and a second entry on the BFF/web parity list for five
 * procedures; nesting them under `push.channels` keeps ONE surface honest.
 *
 * ── WHY `push:stats` ────────────────────────────────────────────────────────
 * Channel configuration decides where the platform makes outbound requests, so it is
 * an operator concern even for a project-scoped channel. The catalog's push resource
 * is the closest existing capability; a dedicated `notifications:*` action would be a
 * catalog change, not a contract change.
 */
@Controller()
export class NotificationChannelsController {
    @Implement(pushContract.channels.list)
    list() {
        return procedure(pushContract.channels.list)
            .use(requireAuth())
            .use(accessRequired(Push.can('stats')))
            .effect(function* ({ input }) {
                const channels = yield* NotificationChannelsService
                return {
                    channels: yield* channels.list(input.projectId ?? null),
                }
            })
    }

    @Implement(pushContract.channels.create)
    create() {
        return procedure(pushContract.channels.create)
            .use(requireAuth())
            .use(accessRequired(Push.can('stats')))
            .effect(function* ({ input }) {
                const channels = yield* NotificationChannelsService
                return yield* channels.create(input)
            })
    }

    @Implement(pushContract.channels.update)
    update() {
        return procedure(pushContract.channels.update)
            .use(requireAuth())
            .use(accessRequired(Push.can('stats')))
            .effect(function* ({ input }) {
                const channels = yield* NotificationChannelsService
                return yield* channels.update(input.params.id, input.body ?? {})
            })
    }

    @Implement(pushContract.channels.delete)
    delete() {
        return procedure(pushContract.channels.delete)
            .use(requireAuth())
            .use(accessRequired(Push.can('stats')))
            .effect(function* ({ input }) {
                const channels = yield* NotificationChannelsService
                yield* channels.remove(input.params.id)
                return { deleted: true as const }
            })
    }

    @Implement(pushContract.channels.test)
    test() {
        return procedure(pushContract.channels.test)
            .use(requireAuth())
            .use(accessRequired(Push.can('stats')))
            .effect(function* ({ input }) {
                const channels = yield* NotificationChannelsService
                return yield* channels.test(input.params.id)
            })
    }

    /**
     * The attempt ledger: what was sent, what was suppressed and what a test
     * answered. Reads the rows the dispatcher writes; nothing is inferred.
     */
    @Implement(pushContract.channels.deliveries)
    deliveries() {
        return procedure(pushContract.channels.deliveries)
            .use(requireAuth())
            .use(accessRequired(Push.can('stats')))
            .effect(function* ({ input }) {
                const channels = yield* NotificationChannelsService
                return yield* channels.deliveries(input)
            })
    }
}
