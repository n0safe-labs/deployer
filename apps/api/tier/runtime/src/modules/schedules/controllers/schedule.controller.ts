import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'
import { ORPCError } from '@orpc/client'

import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    scheduleCreateContract,
    scheduleDeleteContract,
    scheduleListContract,
    scheduleListRunsContract,
    scheduleRunNowContract,
    scheduleTriggerContract,
    scheduleUpdateContract,
} from '@deployer/runtime-contracts'
import {
    requireAuth,
    requireSystemActor,
} from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { ServiceScheduleService } from '../services/service-schedule.service'

/**
 * Project membership is decided beside the data (`SEC-010`): this service cannot see the
 * project tier's collaborator rows, so every handler delegates the check to
 * `ServiceScheduleService`, which resolves the service's project and asserts the role.
 */
const SCOPE_REASON =
    'the schedules service resolves the service\u2019s project and asserts the caller\u2019s project role before acting'

/** A peer call is authenticated by its signed system-actor claim; there is no session. */
const PEER_REASON =
    'the peer signs the system-actor claim that authenticates the call; the handler resolves the schedule it acts on'

@Controller()
export class ScheduleController {
    @Implement(scheduleListContract)
    list() {
        return procedure(scheduleListContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const schedules = yield* ServiceScheduleService
                return {
                    data: yield* schedules.list({
                        serviceId: input.query.serviceId,
                        requesterId: callerId(context),
                    }),
                }
            })
    }

    @Implement(scheduleCreateContract)
    create() {
        return procedure(scheduleCreateContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const schedules = yield* ServiceScheduleService
                return yield* schedules.create({
                    serviceId: input.serviceId,
                    body: input,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(scheduleUpdateContract)
    update() {
        return procedure(scheduleUpdateContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const schedules = yield* ServiceScheduleService
                return yield* schedules.update({
                    id: input.params.id,
                    body: input.body,
                    requesterId: callerId(context),
                })
            })
    }

    @Implement(scheduleDeleteContract)
    delete() {
        return procedure(scheduleDeleteContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const schedules = yield* ServiceScheduleService
                yield* schedules.remove({
                    id: input.params.id,
                    requesterId: callerId(context),
                })
                return { deleted: true as const }
            })
    }

    @Implement(scheduleListRunsContract)
    listRuns() {
        return procedure(scheduleListRunsContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const schedules = yield* ServiceScheduleService
                return {
                    data: yield* schedules.listRuns({
                        id: input.params.id,
                        limit: input.query.limit,
                        requesterId: callerId(context),
                    }),
                }
            })
    }

    @Implement(scheduleRunNowContract)
    runNow() {
        return procedure(scheduleRunNowContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const schedules = yield* ServiceScheduleService
                return yield* schedules.runNow({
                    id: input.params.id,
                    trigger: 'manual',
                    requesterId: callerId(context),
                })
            })
    }

    /** Registered before any `/:id` mutation a future route could add; a peer only. */
    @Implement(scheduleTriggerContract)
    trigger() {
        return procedure(scheduleTriggerContract)
            .use(requireSystemActor('runtime'))
            .use(accessDelegated(PEER_REASON))
            .effect(function* ({ input }) {
                const schedules = yield* ServiceScheduleService
                return yield* schedules.runNow({
                    id: input.params.id,
                    trigger: 'webhook',
                    requesterId: null,
                })
            })
    }
}

function callerId(context: {
    readonly auth: { readonly user: { readonly id: string } | null }
}): string {
    if (context.auth.user === null) {
        throw new ORPCError('UNAUTHORIZED', {
            message: 'Authentication required',
        })
    }
    return context.auth.user.id
}
