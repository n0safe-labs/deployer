import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { UsageService } from '../services/usage.service'

const DELEGATED =
    'identity decides what this caller may read or change in analytics; the BFF forwards the credentials'

/**
 * Usage: consumption, the by-group breakdown, stored reports and their schedules.
 *
 * Access is delegated: identity enforces its own capabilities on each leg and refuses what the
 * caller may not do. The read names a refused leg `denied` instead of failing the screen.
 */
@Controller()
export class UsageController {
    @Implement(bffContract.usage.get)
    get() {
        return procedure(bffContract.usage.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const usage = yield* UsageService
                return yield* usage.screen(input.query.range)
            })
    }

    @Implement(bffContract.usage.reportGenerate)
    reportGenerate() {
        return procedure(bffContract.usage.reportGenerate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const usage = yield* UsageService
                return yield* usage.generateReport(input)
            })
    }

    @Implement(bffContract.usage.reportDelete)
    reportDelete() {
        return procedure(bffContract.usage.reportDelete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const usage = yield* UsageService
                return yield* usage.deleteReport(input.reportId)
            })
    }

    @Implement(bffContract.usage.reportFile)
    reportFile() {
        return procedure(bffContract.usage.reportFile)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const usage = yield* UsageService
                return yield* usage.reportFile(input.reportId)
            })
    }

    @Implement(bffContract.usage.scheduleCreate)
    scheduleCreate() {
        return procedure(bffContract.usage.scheduleCreate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const usage = yield* UsageService
                return yield* usage.createSchedule(input)
            })
    }

    @Implement(bffContract.usage.scheduleUpdate)
    scheduleUpdate() {
        return procedure(bffContract.usage.scheduleUpdate)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const usage = yield* UsageService
                return yield* usage.updateSchedule(input)
            })
    }

    @Implement(bffContract.usage.scheduleDelete)
    scheduleDelete() {
        return procedure(bffContract.usage.scheduleDelete)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const usage = yield* UsageService
                return yield* usage.deleteSchedule(input.id)
            })
    }
}
