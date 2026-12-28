import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { jobsInternalContract } from '@deployer/jobs-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { JobQueueService } from '../services/job-queue.service'

/**
 * svc-jobs owns the durable queue, dead letters and schedules. Peer services and
 * workers delegate enqueue, claim, lease and schedule operations to jobs, so this
 * internal surface is delegated, never public.
 */
const DELEGATED_REASON =
    'jobs owns the durable queue, dead letters and schedules; peer services and workers delegate enqueue, claim, lease and schedule operations to jobs, and jobs decides what they mean'

/**
 * The job queue's internal surface.
 *
 * ── WHY THESE HANDLERS ARE NOT IN A PUBLIC CONTRACT ────────────────────────
 * Every one needs a signed system-actor claim. Publishing them on the public
 * router would advertise endpoints no session can reach.
 *
 * ── NO INJECTION ───────────────────────────────────────────────────────────
 * `.effect()` resolves `JobQueueService` from `effect/context`, which the module
 * declares. The controller only forwards the input.
 */
@Controller()
export class JobsInternalController {
    @Implement(jobsInternalContract.enqueue)
    enqueue() {
        return procedure(jobsInternalContract.enqueue)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.enqueue(input)
            })
    }

    @Implement(jobsInternalContract.claim)
    claim() {
        return procedure(jobsInternalContract.claim)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.claim(input)
            })
    }

    @Implement(jobsInternalContract.heartbeat)
    heartbeat() {
        return procedure(jobsInternalContract.heartbeat)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.heartbeat(input)
            })
    }

    @Implement(jobsInternalContract.complete)
    complete() {
        return procedure(jobsInternalContract.complete)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.complete(input)
            })
    }

    @Implement(jobsInternalContract.fail)
    fail() {
        return procedure(jobsInternalContract.fail)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.fail(input)
            })
    }

    @Implement(jobsInternalContract.cancel)
    cancel() {
        return procedure(jobsInternalContract.cancel)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.cancel(input)
            })
    }

    @Implement(jobsInternalContract.get)
    get() {
        return procedure(jobsInternalContract.get)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.get(input)
            })
    }

    @Implement(jobsInternalContract.list)
    list() {
        return procedure(jobsInternalContract.list)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.list(input)
            })
    }

    @Implement(jobsInternalContract.reap)
    reap() {
        return procedure(jobsInternalContract.reap)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.reap(input)
            })
    }

    @Implement(jobsInternalContract.deadLetters.list)
    deadLettersList() {
        return procedure(jobsInternalContract.deadLetters.list)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.deadLettersList(input)
            })
    }

    @Implement(jobsInternalContract.deadLetters.replay)
    deadLettersReplay() {
        return procedure(jobsInternalContract.deadLetters.replay)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.deadLettersReplay(input)
            })
    }

    @Implement(jobsInternalContract.schedules.upsert)
    schedulesUpsert() {
        return procedure(jobsInternalContract.schedules.upsert)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.schedulesUpsert(input)
            })
    }

    @Implement(jobsInternalContract.schedules.list)
    schedulesList() {
        return procedure(jobsInternalContract.schedules.list)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.schedulesList(input)
            })
    }

    @Implement(jobsInternalContract.schedules.delete)
    schedulesDelete() {
        return procedure(jobsInternalContract.schedules.delete)
            .use(requireSystemActor('jobs'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const queue = yield* JobQueueService
                return yield* queue.schedulesDelete(input)
            })
    }
}
