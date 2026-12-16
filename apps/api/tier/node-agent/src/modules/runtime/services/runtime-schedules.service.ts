import { Context, Effect } from 'effect'

import {
    runtimeScheduleActionInputSchema,
    runtimeScheduleCreateInputSchema,
    runtimeScheduleIdParamsSchema,
    runtimeScheduleRunParamsSchema,
    runtimeScheduleRunsListQuerySchema,
    runtimeScheduleUpdateInputSchema,
} from '@deployer/runtime-app-contracts'

import { NodeState } from '../../node/services/node-state/node-state.service'

import {
    RuntimeDomainGateway,
    type RuntimeDomainCall,
    type RuntimeDomainError,
    type RuntimeSchedule,
    type RuntimeScheduleList,
    type RuntimeScheduleRun,
    type RuntimeScheduleRunsList,
} from './runtime-domain-gateway.service'

export class RuntimeSchedulesInvalidArgumentError extends Error {
    readonly code = 'INVALID_ARGUMENT' as const

    constructor(
        readonly reason: string,
        message: string
    ) {
        super(message)
        this.name = 'RuntimeSchedulesInvalidArgumentError'
    }
}

export type RuntimeSchedulesServiceShape = {
    readonly list: (
        call: RuntimeDomainCall
    ) => Effect.Effect<
        RuntimeScheduleList,
        RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly get: (
        call: RuntimeDomainCall,
        scheduleId: unknown
    ) => Effect.Effect<
        RuntimeSchedule,
        RuntimeSchedulesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly create: (
        call: RuntimeDomainCall,
        input: unknown
    ) => Effect.Effect<
        RuntimeSchedule,
        RuntimeSchedulesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly update: (
        call: RuntimeDomainCall,
        scheduleId: unknown,
        input: unknown
    ) => Effect.Effect<
        RuntimeSchedule,
        RuntimeSchedulesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly delete: (
        call: RuntimeDomainCall,
        scheduleId: unknown
    ) => Effect.Effect<
        RuntimeSchedule,
        RuntimeSchedulesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly pause: (
        call: RuntimeDomainCall,
        scheduleId: unknown,
        input: unknown
    ) => Effect.Effect<
        RuntimeSchedule,
        RuntimeSchedulesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly resume: (
        call: RuntimeDomainCall,
        scheduleId: unknown,
        input: unknown
    ) => Effect.Effect<
        RuntimeSchedule,
        RuntimeSchedulesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly runNow: (
        call: RuntimeDomainCall,
        scheduleId: unknown,
        input: unknown
    ) => Effect.Effect<
        RuntimeScheduleRun,
        RuntimeSchedulesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly runs: (
        call: RuntimeDomainCall,
        scheduleId: unknown,
        query: unknown
    ) => Effect.Effect<
        RuntimeScheduleRunsList,
        RuntimeSchedulesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
    readonly getRun: (
        call: RuntimeDomainCall,
        scheduleId: unknown,
        runId: unknown
    ) => Effect.Effect<
        RuntimeScheduleRun,
        RuntimeSchedulesInvalidArgumentError | RuntimeDomainError,
        RuntimeDomainGateway | NodeState
    >
}

function parseScheduleId(
    scheduleId: unknown
): string | RuntimeSchedulesInvalidArgumentError {
    const parsed = runtimeScheduleIdParamsSchema.safeParse({ scheduleId })
    return parsed.success
        ? parsed.data.scheduleId
        : new RuntimeSchedulesInvalidArgumentError(
              'invalid_schedule_id',
              'Schedule id is invalid'
          )
}

export class RuntimeSchedulesServiceImpl implements RuntimeSchedulesServiceShape {
    list(
        call: RuntimeDomainCall
    ): ReturnType<RuntimeSchedulesServiceShape['list']> {
        return Effect.gen(function* () {
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.listSchedules(call)
        })
    }

    get(
        call: RuntimeDomainCall,
        scheduleId: unknown
    ): ReturnType<RuntimeSchedulesServiceShape['get']> {
        return Effect.gen(function* () {
            const parsedId = parseScheduleId(scheduleId)
            if (parsedId instanceof RuntimeSchedulesInvalidArgumentError) {
                return yield* Effect.fail(parsedId)
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.getSchedule(call, parsedId)
        })
    }

    create(
        call: RuntimeDomainCall,
        input: unknown
    ): ReturnType<RuntimeSchedulesServiceShape['create']> {
        return Effect.gen(function* () {
            const parsed = runtimeScheduleCreateInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeSchedulesInvalidArgumentError(
                        'invalid_create_input',
                        'Schedule create request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.createSchedule(call, parsed.data)
        })
    }

    update(
        call: RuntimeDomainCall,
        scheduleId: unknown,
        input: unknown
    ): ReturnType<RuntimeSchedulesServiceShape['update']> {
        return Effect.gen(function* () {
            const parsedId = parseScheduleId(scheduleId)
            if (parsedId instanceof RuntimeSchedulesInvalidArgumentError) {
                return yield* Effect.fail(parsedId)
            }
            const parsed = runtimeScheduleUpdateInputSchema.safeParse(input)
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeSchedulesInvalidArgumentError(
                        'invalid_update_input',
                        'Schedule update request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.updateSchedule(call, parsedId, parsed.data)
        })
    }

    delete(
        call: RuntimeDomainCall,
        scheduleId: unknown
    ): ReturnType<RuntimeSchedulesServiceShape['delete']> {
        return Effect.gen(function* () {
            const parsedId = parseScheduleId(scheduleId)
            if (parsedId instanceof RuntimeSchedulesInvalidArgumentError) {
                return yield* Effect.fail(parsedId)
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.deleteSchedule(call, parsedId)
        })
    }

    pause(
        call: RuntimeDomainCall,
        scheduleId: unknown,
        input: unknown
    ): ReturnType<RuntimeSchedulesServiceShape['pause']> {
        return Effect.gen(function* () {
            const parsedId = parseScheduleId(scheduleId)
            if (parsedId instanceof RuntimeSchedulesInvalidArgumentError) {
                return yield* Effect.fail(parsedId)
            }
            const parsed = runtimeScheduleActionInputSchema.safeParse(
                input ?? {}
            )
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeSchedulesInvalidArgumentError(
                        'invalid_action_input',
                        'Schedule action request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.pauseSchedule(call, parsedId, parsed.data)
        })
    }

    resume(
        call: RuntimeDomainCall,
        scheduleId: unknown,
        input: unknown
    ): ReturnType<RuntimeSchedulesServiceShape['resume']> {
        return Effect.gen(function* () {
            const parsedId = parseScheduleId(scheduleId)
            if (parsedId instanceof RuntimeSchedulesInvalidArgumentError) {
                return yield* Effect.fail(parsedId)
            }
            const parsed = runtimeScheduleActionInputSchema.safeParse(
                input ?? {}
            )
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeSchedulesInvalidArgumentError(
                        'invalid_action_input',
                        'Schedule action request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.resumeSchedule(call, parsedId, parsed.data)
        })
    }

    runNow(
        call: RuntimeDomainCall,
        scheduleId: unknown,
        input: unknown
    ): ReturnType<RuntimeSchedulesServiceShape['runNow']> {
        return Effect.gen(function* () {
            const parsedId = parseScheduleId(scheduleId)
            if (parsedId instanceof RuntimeSchedulesInvalidArgumentError) {
                return yield* Effect.fail(parsedId)
            }
            const parsed = runtimeScheduleActionInputSchema.safeParse(
                input ?? {}
            )
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeSchedulesInvalidArgumentError(
                        'invalid_action_input',
                        'Schedule action request is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.runNowSchedule(call, parsedId, parsed.data)
        })
    }

    runs(
        call: RuntimeDomainCall,
        scheduleId: unknown,
        query: unknown
    ): ReturnType<RuntimeSchedulesServiceShape['runs']> {
        return Effect.gen(function* () {
            const parsedId = parseScheduleId(scheduleId)
            if (parsedId instanceof RuntimeSchedulesInvalidArgumentError) {
                return yield* Effect.fail(parsedId)
            }
            const parsedQuery = runtimeScheduleRunsListQuerySchema.safeParse(
                query ?? {}
            )
            if (!parsedQuery.success) {
                return yield* Effect.fail(
                    new RuntimeSchedulesInvalidArgumentError(
                        'invalid_query',
                        'Schedule runs query is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.listScheduleRuns(
                call,
                parsedId,
                parsedQuery.data
            )
        })
    }

    getRun(
        call: RuntimeDomainCall,
        scheduleId: unknown,
        runId: unknown
    ): ReturnType<RuntimeSchedulesServiceShape['getRun']> {
        return Effect.gen(function* () {
            const parsed = runtimeScheduleRunParamsSchema.safeParse({
                scheduleId,
                runId,
            })
            if (!parsed.success) {
                return yield* Effect.fail(
                    new RuntimeSchedulesInvalidArgumentError(
                        'invalid_run_params',
                        'Schedule run id is invalid'
                    )
                )
            }
            const gateway = yield* RuntimeDomainGateway
            return yield* gateway.getScheduleRun(
                call,
                parsed.data.scheduleId,
                parsed.data.runId
            )
        })
    }
}

export class RuntimeSchedulesService extends Context.Service<
    RuntimeSchedulesService,
    RuntimeSchedulesServiceShape
>()('node-agent/RuntimeSchedulesService') {
    static readonly live = RuntimeSchedulesServiceImpl
}
