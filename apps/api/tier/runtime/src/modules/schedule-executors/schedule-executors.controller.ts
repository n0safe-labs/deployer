import { Controller } from '@nestjs/common'
import { ORPCError } from '@orpc/client'
import { Implement } from '@orpc/nest'
import { Effect } from 'effect'

import {
    scheduleExecutorConfigureContract,
    scheduleExecutorDeleteContract,
    scheduleExecutorOperationsContract,
    scheduleExecutorResumeContract,
    scheduleExecutorStatusContract,
    scheduleExecutorSuspendContract,
    scheduleExecutorSyncContract,
    scheduleExecutorTriggerContract,
    scheduleExecutorUpdateContract,
} from '@deployer/runtime-contracts/modules/schedule-executors/contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import {
    ScheduleExecutorDependencyMissing,
    ScheduleExecutorIdempotencyConflict,
    ScheduleExecutorRefused,
    ScheduleExecutorUpstreamFailed,
    isScheduleExecutorDomainError,
    type ScheduleExecutorDomainError,
} from './schedule-executor.errors'
import { ScheduleExecutorService } from './schedule-executor.service'

/**
 * Project membership is decided beside the data: the service resolves the
 * stored schedule's service -> project, verifies membership through
 * ProjectAccessService, and refuses mismatched mapping scopes. Caller-supplied
 * tenant ids are rejected by strict schemas and never trusted.
 */
const SCOPE_REASON =
    'the schedule executor service resolves the stored schedule project and verifies the caller role before reading or mutating external executor mappings'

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

function toOrpcError(
    error: ScheduleExecutorDomainError
): ORPCError<string, unknown> {
    if (error instanceof ScheduleExecutorDependencyMissing) {
        return new ORPCError('SCHEDULE_EXECUTOR_DEPENDENCY_MISSING', {
            message: error.reason,
            data: {
                code: error.code,
                message: error.reason,
                reason: error.reason,
                dependency: error.dependency,
                manualPath: error.manualPath,
            },
        })
    }
    if (error instanceof ScheduleExecutorRefused) {
        return new ORPCError('SCHEDULE_EXECUTOR_REFUSED', {
            message: error.reason,
            data: {
                code: error.code,
                message: error.reason,
                reason: error.reason,
                dependency: error.dependency,
                manualPath: error.manualPath,
            },
        })
    }
    if (error instanceof ScheduleExecutorUpstreamFailed) {
        return new ORPCError('SCHEDULE_EXECUTOR_UPSTREAM_FAILED', {
            message: error.reason,
            data: {
                code: error.code,
                message: error.reason,
                reason: error.reason,
                provider: error.provider,
                operation: error.operation,
                status: error.status,
            },
        })
    }
    if (error instanceof ScheduleExecutorIdempotencyConflict) {
        return new ORPCError('SCHEDULE_EXECUTOR_IDEMPOTENCY_CONFLICT', {
            message: error.reason,
            data: {
                code: error.code,
                message: error.reason,
                reason: error.reason,
                operation: error.operation,
                idempotencyKey: error.idempotencyKey,
            },
        })
    }
    const unreachable = error as never
    throw new Error(String(unreachable))
}

function mapFailures<A, E, R>(
    effect: Effect.Effect<A, E, R>
): Effect.Effect<A, unknown, R> {
    return effect.pipe(
        Effect.mapError((error) =>
            isScheduleExecutorDomainError(error) ? toOrpcError(error) : error
        )
    )
}

@Controller()
export class ScheduleExecutorsController {
    @Implement(scheduleExecutorStatusContract)
    status() {
        return procedure(scheduleExecutorStatusContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const executors = yield* ScheduleExecutorService
                return yield* mapFailures(
                    executors.status({
                        scheduleId: input.params.scheduleId,
                        requesterId: callerId(context),
                        ...(input.query.provider === undefined
                            ? {}
                            : { provider: input.query.provider }),
                        limit: input.query.limit,
                    })
                )
            })
    }

    @Implement(scheduleExecutorOperationsContract)
    operations() {
        return procedure(scheduleExecutorOperationsContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const executors = yield* ScheduleExecutorService
                return yield* mapFailures(
                    executors.operations({
                        scheduleId: input.params.scheduleId,
                        requesterId: callerId(context),
                        ...(input.query.provider === undefined
                            ? {}
                            : { provider: input.query.provider }),
                        limit: input.query.limit,
                    })
                )
            })
    }

    @Implement(scheduleExecutorConfigureContract)
    configure() {
        return procedure(scheduleExecutorConfigureContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const executors = yield* ScheduleExecutorService
                return yield* mapFailures(
                    executors.configure({
                        scheduleId: input.params.scheduleId,
                        requesterId: callerId(context),
                        body: input.body,
                    })
                )
            })
    }

    @Implement(scheduleExecutorUpdateContract)
    update() {
        return procedure(scheduleExecutorUpdateContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const executors = yield* ScheduleExecutorService
                return yield* mapFailures(
                    executors.update({
                        scheduleId: input.params.scheduleId,
                        requesterId: callerId(context),
                        body: input.body,
                    })
                )
            })
    }

    @Implement(scheduleExecutorSuspendContract)
    suspend() {
        return procedure(scheduleExecutorSuspendContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const executors = yield* ScheduleExecutorService
                return yield* mapFailures(
                    executors.suspend({
                        scheduleId: input.params.scheduleId,
                        requesterId: callerId(context),
                        body: input.body,
                    })
                )
            })
    }

    @Implement(scheduleExecutorResumeContract)
    resume() {
        return procedure(scheduleExecutorResumeContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const executors = yield* ScheduleExecutorService
                return yield* mapFailures(
                    executors.resume({
                        scheduleId: input.params.scheduleId,
                        requesterId: callerId(context),
                        body: input.body,
                    })
                )
            })
    }

    @Implement(scheduleExecutorTriggerContract)
    trigger() {
        return procedure(scheduleExecutorTriggerContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const executors = yield* ScheduleExecutorService
                return yield* mapFailures(
                    executors.trigger({
                        scheduleId: input.params.scheduleId,
                        requesterId: callerId(context),
                        body: input.body,
                    })
                )
            })
    }

    @Implement(scheduleExecutorSyncContract)
    sync() {
        return procedure(scheduleExecutorSyncContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const executors = yield* ScheduleExecutorService
                return yield* mapFailures(
                    executors.sync({
                        scheduleId: input.params.scheduleId,
                        requesterId: callerId(context),
                        body: input.body,
                    })
                )
            })
    }

    @Implement(scheduleExecutorDeleteContract)
    delete() {
        return procedure(scheduleExecutorDeleteContract)
            .use(requireAuth())
            .use(accessDelegated(SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const executors = yield* ScheduleExecutorService
                return yield* mapFailures(
                    executors.delete({
                        scheduleId: input.params.scheduleId,
                        requesterId: callerId(context),
                        query: input.query,
                    })
                )
            })
    }
}
