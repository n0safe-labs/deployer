import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffScheduleExecutorsContract } from '@deployer/bff-contracts/modules/schedule-executors/schedule-executors'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ScheduleExecutorsService } from '../services/schedule-executors.service'

/**
 * External schedule executor console procedures. Access is delegated:
 * the runtime resolves the stored schedule's service -> project and asserts
 * the caller's role; the BFF forwards the caller's credentials unchanged.
 */
const DELEGATED =
    'the runtime schedule executor service resolves the schedule project, verifies caller membership and refuses cross-tenant mappings; the BFF forwards credentials and never converts a refusal into success'

@Controller()
export class ScheduleExecutorsController {
    @Implement(bffScheduleExecutorsContract.status)
    status() {
        return procedure(bffScheduleExecutorsContract.status)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const executors = yield* ScheduleExecutorsService
                return yield* executors.status(
                    input.params.serviceId,
                    input.params.scheduleId,
                    input.query
                )
            })
    }

    @Implement(bffScheduleExecutorsContract.operations)
    operations() {
        return procedure(bffScheduleExecutorsContract.operations)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const executors = yield* ScheduleExecutorsService
                return yield* executors.operations(
                    input.params.serviceId,
                    input.params.scheduleId,
                    input.query
                )
            })
    }

    @Implement(bffScheduleExecutorsContract.configure)
    configure() {
        return procedure(bffScheduleExecutorsContract.configure)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const executors = yield* ScheduleExecutorsService
                return yield* executors.configure(
                    input.params.serviceId,
                    input.params.scheduleId,
                    input.body
                )
            })
    }

    @Implement(bffScheduleExecutorsContract.update)
    update() {
        return procedure(bffScheduleExecutorsContract.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const executors = yield* ScheduleExecutorsService
                return yield* executors.update(
                    input.params.serviceId,
                    input.params.scheduleId,
                    input.body
                )
            })
    }

    @Implement(bffScheduleExecutorsContract.suspend)
    suspend() {
        return procedure(bffScheduleExecutorsContract.suspend)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const executors = yield* ScheduleExecutorsService
                return yield* executors.suspend(
                    input.params.serviceId,
                    input.params.scheduleId,
                    input.body
                )
            })
    }

    @Implement(bffScheduleExecutorsContract.resume)
    resume() {
        return procedure(bffScheduleExecutorsContract.resume)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const executors = yield* ScheduleExecutorsService
                return yield* executors.resume(
                    input.params.serviceId,
                    input.params.scheduleId,
                    input.body
                )
            })
    }

    @Implement(bffScheduleExecutorsContract.trigger)
    trigger() {
        return procedure(bffScheduleExecutorsContract.trigger)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const executors = yield* ScheduleExecutorsService
                return yield* executors.trigger(
                    input.params.serviceId,
                    input.params.scheduleId,
                    input.body
                )
            })
    }

    @Implement(bffScheduleExecutorsContract.sync)
    sync() {
        return procedure(bffScheduleExecutorsContract.sync)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const executors = yield* ScheduleExecutorsService
                return yield* executors.sync(
                    input.params.serviceId,
                    input.params.scheduleId,
                    input.body
                )
            })
    }

    @Implement(bffScheduleExecutorsContract.delete)
    delete() {
        return procedure(bffScheduleExecutorsContract.delete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const executors = yield* ScheduleExecutorsService
                return yield* executors.delete(
                    input.params.serviceId,
                    input.params.scheduleId,
                    input.query
                )
            })
    }
}
