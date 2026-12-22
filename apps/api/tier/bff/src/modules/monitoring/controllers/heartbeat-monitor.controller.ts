import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { monitorsContract } from '@deployer/bff-contracts/modules/monitors/monitors'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import {
    HEARTBEAT_MONITOR_READ_ROLES,
    HEARTBEAT_MONITOR_WRITE_ROLES,
} from '../monitoring.access'
import { HeartbeatMonitorService } from '../services/heartbeat-monitor.service'

export {
    HEARTBEAT_MONITOR_READ_ROLES,
    HEARTBEAT_MONITOR_WRITE_ROLES,
} from '../monitoring.access'

const DELEGATED =
    'the BFF owns heartbeat monitor rows, ping history and the transition timeline; the platform role is re-checked here before any access, and the tenant comes from the request context'

/**
 * `/monitors` management surface (authenticated oRPC).
 *
 * The public ping route is a separate plain controller because the ping token
 * is the credential and there is no session. Every procedure here carries
 * exactly one access* declaration (`accessDelegated`) after the auth+role
 * gates; the repository scopes every row by `currentOrganizationId()`.
 */
@Controller()
export class HeartbeatMonitorController {
    @Implement(monitorsContract.list)
    list() {
        return procedure(monitorsContract.list)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_READ_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const monitors = yield* HeartbeatMonitorService
                return yield* monitors.list()
            })
    }

    @Implement(monitorsContract.get)
    get() {
        return procedure(monitorsContract.get)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_READ_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const monitors = yield* HeartbeatMonitorService
                return yield* monitors.get(input.params.id)
            })
    }

    @Implement(monitorsContract.create)
    create() {
        return procedure(monitorsContract.create)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const monitors = yield* HeartbeatMonitorService
                return yield* monitors.create(
                    context.auth.requireAuth().user.id,
                    input
                )
            })
    }

    @Implement(monitorsContract.update)
    update() {
        return procedure(monitorsContract.update)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const monitors = yield* HeartbeatMonitorService
                return yield* monitors.update(
                    context.auth.requireAuth().user.id,
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(monitorsContract.delete)
    delete() {
        return procedure(monitorsContract.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const monitors = yield* HeartbeatMonitorService
                return yield* monitors.remove(input.params.id)
            })
    }

    @Implement(monitorsContract.pause)
    pause() {
        return procedure(monitorsContract.pause)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const monitors = yield* HeartbeatMonitorService
                return yield* monitors.pause(
                    context.auth.requireAuth().user.id,
                    input.params.id
                )
            })
    }

    @Implement(monitorsContract.resume)
    resume() {
        return procedure(monitorsContract.resume)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const monitors = yield* HeartbeatMonitorService
                return yield* monitors.resume(
                    context.auth.requireAuth().user.id,
                    input.params.id
                )
            })
    }

    @Implement(monitorsContract.revoke)
    revoke() {
        return procedure(monitorsContract.revoke)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const monitors = yield* HeartbeatMonitorService
                return yield* monitors.revoke(
                    context.auth.requireAuth().user.id,
                    input.params.id
                )
            })
    }

    @Implement(monitorsContract.rotateToken)
    rotateToken() {
        return procedure(monitorsContract.rotateToken)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_WRITE_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const monitors = yield* HeartbeatMonitorService
                return yield* monitors.rotateToken(
                    context.auth.requireAuth().user.id,
                    input.params.id
                )
            })
    }

    @Implement(monitorsContract.history)
    history() {
        return procedure(monitorsContract.history)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_READ_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const monitors = yield* HeartbeatMonitorService
                return yield* monitors.history(input.params.id, input.query)
            })
    }

    @Implement(monitorsContract.timeline)
    timeline() {
        return procedure(monitorsContract.timeline)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_READ_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const monitors = yield* HeartbeatMonitorService
                return yield* monitors.timeline(input.params.id, input.query)
            })
    }

    @Implement(monitorsContract.status)
    status() {
        return procedure(monitorsContract.status)
            .use(requireAuth())
            .use(requirePlatformRole([...HEARTBEAT_MONITOR_READ_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const monitors = yield* HeartbeatMonitorService
                return yield* monitors.status()
            })
    }
}
