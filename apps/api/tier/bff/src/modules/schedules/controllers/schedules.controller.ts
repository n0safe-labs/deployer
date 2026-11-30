import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { SchedulesService } from '../services/schedules.service'

/**
 * The service Schedules tab.
 *
 * Access is delegated for every procedure: the runtime resolves the service's project and asserts
 * the caller's role before reading or writing. The BFF forwards the caller's credentials, so the
 * console cannot be allowed something the runtime would refuse.
 */
const DELEGATED =
    'the runtime service resolves the schedule’s project and decides what the caller may read or change; the BFF forwards the credentials'

@Controller()
export class SchedulesController {
    @Implement(bffContract.services.schedules.list)
    list() {
        return procedure(bffContract.services.schedules.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const schedules = yield* SchedulesService
                return yield* schedules.list(input.params.serviceId)
            })
    }

    @Implement(bffContract.services.schedules.create)
    create() {
        return procedure(bffContract.services.schedules.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const schedules = yield* SchedulesService
                return yield* schedules.create(
                    input.params.serviceId,
                    input.body
                )
            })
    }

    @Implement(bffContract.services.schedules.update)
    update() {
        return procedure(bffContract.services.schedules.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const schedules = yield* SchedulesService
                return yield* schedules.update(
                    input.params.serviceId,
                    input.params.scheduleId,
                    input.body
                )
            })
    }

    @Implement(bffContract.services.schedules.remove)
    remove() {
        return procedure(bffContract.services.schedules.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const schedules = yield* SchedulesService
                return yield* schedules.remove(
                    input.params.serviceId,
                    input.params.scheduleId
                )
            })
    }

    @Implement(bffContract.services.schedules.runs)
    runs() {
        return procedure(bffContract.services.schedules.runs)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const schedules = yield* SchedulesService
                return yield* schedules.runs(
                    input.params.serviceId,
                    input.params.scheduleId,
                    input.query.limit
                )
            })
    }

    @Implement(bffContract.services.schedules.runNow)
    runNow() {
        return procedure(bffContract.services.schedules.runNow)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const schedules = yield* SchedulesService
                return yield* schedules.runNow(
                    input.params.serviceId,
                    input.params.scheduleId
                )
            })
    }
}
