import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { OnCallSettings } from '../on-call.access'
import { OnCallService } from '../services/on-call.service'

const READ_ROLES = ['superAdmin', 'admin', 'operator'] as const
const WRITE_ROLES = ['superAdmin', 'admin'] as const

/**
 * On-call schedules, overrides and escalation policies.
 *
 * The rows are platform-wide: a schedule names people from the platform user table,
 * not a project. Operators may read the page so they can see who is on call; only
 * admins may change the rotation or the policy that pages people.
 */
@Controller()
export class OnCallController {
    @Implement(bffContract.onCall.overview)
    overview() {
        return procedure(bffContract.onCall.overview)
            .use(requireAuth())
            .use(requirePlatformRole([...READ_ROLES]))
            .use(accessRequired(OnCallSettings.can('read')))
            .effect(function* () {
                const onCall = yield* OnCallService
                return yield* onCall.overview()
            })
    }

    @Implement(bffContract.onCall.createSchedule)
    createSchedule() {
        return procedure(bffContract.onCall.createSchedule)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(OnCallSettings.can('manage')))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallService
                return yield* onCall.createSchedule(input)
            })
    }

    @Implement(bffContract.onCall.updateSchedule)
    updateSchedule() {
        return procedure(bffContract.onCall.updateSchedule)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(OnCallSettings.can('manage')))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallService
                return yield* onCall.updateSchedule(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(bffContract.onCall.deleteSchedule)
    deleteSchedule() {
        return procedure(bffContract.onCall.deleteSchedule)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(OnCallSettings.can('manage')))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallService
                return yield* onCall.deleteSchedule(input.params.id)
            })
    }

    @Implement(bffContract.onCall.createOverride)
    createOverride() {
        return procedure(bffContract.onCall.createOverride)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(OnCallSettings.can('manage')))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallService
                return yield* onCall.createOverride(input)
            })
    }

    @Implement(bffContract.onCall.deleteOverride)
    deleteOverride() {
        return procedure(bffContract.onCall.deleteOverride)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(OnCallSettings.can('manage')))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallService
                return yield* onCall.deleteOverride(input.params.id)
            })
    }

    @Implement(bffContract.onCall.createPolicy)
    createPolicy() {
        return procedure(bffContract.onCall.createPolicy)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(OnCallSettings.can('manage')))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallService
                return yield* onCall.createPolicy(input)
            })
    }

    @Implement(bffContract.onCall.updatePolicy)
    updatePolicy() {
        return procedure(bffContract.onCall.updatePolicy)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(OnCallSettings.can('manage')))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallService
                return yield* onCall.updatePolicy(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(bffContract.onCall.deletePolicy)
    deletePolicy() {
        return procedure(bffContract.onCall.deletePolicy)
            .use(requireAuth())
            .use(requirePlatformRole([...WRITE_ROLES]))
            .use(accessRequired(OnCallSettings.can('manage')))
            .effect(function* ({ input }) {
                const onCall = yield* OnCallService
                return yield* onCall.deletePolicy(input.params.id)
            })
    }
}
