import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { heartbeatNotificationsContract } from '@deployer/bff-contracts/modules/monitors/heartbeat-notifications'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import {
    HEARTBEAT_MONITOR_READ_ROLES,
    HEARTBEAT_MONITOR_WRITE_ROLES,
} from '../monitoring.access'
import { HeartbeatNotificationService } from '../services/heartbeat-notification.service'

const DELEGATED =
    'the BFF owns the tenant-scoped heartbeat notification ledger; the monitor and its deliveries are resolved under the authenticated organization and the platform role is re-checked here before any access'

/**
 * `/monitors/{id}/notifications` ledger read and test-send surface.
 *
 * Every procedure carries exactly one `accessDelegated` after the auth+role
 * gates. The service scopes the monitor lookup to `currentOrganizationId()`,
 * persists the test send idempotently and audits it; a missing/unconfigured
 * channel refuses with a typed dependency error naming the manual path.
 */
@Controller()
export class HeartbeatNotificationController {
    @Implement(heartbeatNotificationsContract.listDeliveries)
    listDeliveries() {
        return procedure(heartbeatNotificationsContract.listDeliveries)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_READ_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const notifications = yield* HeartbeatNotificationService
                return yield* notifications.listDeliveries(
                    input.params.id,
                    input.query
                )
            })
    }

    @Implement(heartbeatNotificationsContract.testSend)
    testSend() {
        return procedure(heartbeatNotificationsContract.testSend)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const user = context.auth.requireAuth().user
                const notifications = yield* HeartbeatNotificationService
                return yield* notifications.testSend({
                    actorUserId: user.id,
                    actorLabel: user.name.trim() || user.email || user.id,
                    monitorId: input.params.id,
                    channelId: input.body.channelId,
                    ...(input.body.idempotencyKey === undefined
                        ? {}
                        : { idempotencyKey: input.body.idempotencyKey }),
                })
            })
    }
}
