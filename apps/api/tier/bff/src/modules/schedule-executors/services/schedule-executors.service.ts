import { Context, Effect } from 'effect'

import type {
    BffScheduleExecutorMutationResult,
    BffScheduleExecutorOperationList,
    BffScheduleExecutorState,
} from '@deployer/bff-contracts/modules/schedule-executors/schedule-executors'
import { scheduleExecutorsContract as runtimeScheduleExecutorsContract } from '@deployer/runtime-contracts/modules/schedule-executors/contracts'
import type {
    ScheduleExecutorActionBody,
    ScheduleExecutorConfigureBody,
    ScheduleExecutorDeleteQuery,
    ScheduleExecutorUpdateBody,
} from '@deployer/runtime-contracts/modules/schedule-executors/schemas'
import {
    scheduleExecutorOperationsQuerySchema,
    scheduleExecutorStatusQuerySchema,
} from '@deployer/runtime-contracts/modules/schedule-executors/schemas'

import {
    preserveScheduleExecutorMutationResult,
    preserveScheduleExecutorOperation,
    preserveScheduleExecutorState,
} from '../schedule-executor.mapper'
import { ScheduleExecutorsClientsPort } from '../schedule-executors.clients.port'

import type z from 'zod/v4'

type ScheduleExecutorStatusQuery = z.output<
    typeof scheduleExecutorStatusQuerySchema
>
type ScheduleExecutorOperationsQuery = z.output<
    typeof scheduleExecutorOperationsQuerySchema
>

function runtimeExecutors() {
    return Effect.gen(function* () {
        const clients = yield* ScheduleExecutorsClientsPort
        return clients.effectFor('runtime', runtimeScheduleExecutorsContract)
    })
}

export type ScheduleExecutorsServiceShape = {
    readonly status: (
        serviceId: string,
        scheduleId: string,
        query: ScheduleExecutorStatusQuery
    ) => Effect.Effect<
        BffScheduleExecutorState,
        unknown,
        ScheduleExecutorsClientsPort
    >
    readonly operations: (
        serviceId: string,
        scheduleId: string,
        query: ScheduleExecutorOperationsQuery
    ) => Effect.Effect<
        BffScheduleExecutorOperationList,
        unknown,
        ScheduleExecutorsClientsPort
    >
    readonly configure: (
        serviceId: string,
        scheduleId: string,
        body: ScheduleExecutorConfigureBody
    ) => Effect.Effect<
        BffScheduleExecutorMutationResult,
        unknown,
        ScheduleExecutorsClientsPort
    >
    readonly update: (
        serviceId: string,
        scheduleId: string,
        body: ScheduleExecutorUpdateBody
    ) => Effect.Effect<
        BffScheduleExecutorMutationResult,
        unknown,
        ScheduleExecutorsClientsPort
    >
    readonly suspend: (
        serviceId: string,
        scheduleId: string,
        body: ScheduleExecutorActionBody
    ) => Effect.Effect<
        BffScheduleExecutorMutationResult,
        unknown,
        ScheduleExecutorsClientsPort
    >
    readonly resume: (
        serviceId: string,
        scheduleId: string,
        body: ScheduleExecutorActionBody
    ) => Effect.Effect<
        BffScheduleExecutorMutationResult,
        unknown,
        ScheduleExecutorsClientsPort
    >
    readonly trigger: (
        serviceId: string,
        scheduleId: string,
        body: ScheduleExecutorActionBody
    ) => Effect.Effect<
        BffScheduleExecutorMutationResult,
        unknown,
        ScheduleExecutorsClientsPort
    >
    readonly sync: (
        serviceId: string,
        scheduleId: string,
        body: ScheduleExecutorActionBody
    ) => Effect.Effect<
        BffScheduleExecutorMutationResult,
        unknown,
        ScheduleExecutorsClientsPort
    >
    readonly delete: (
        serviceId: string,
        scheduleId: string,
        query: ScheduleExecutorDeleteQuery
    ) => Effect.Effect<
        BffScheduleExecutorMutationResult,
        unknown,
        ScheduleExecutorsClientsPort
    >
}

/**
 * Console slice for external schedule executors. Every call is forwarded to the
 * runtime contract through ServiceClientRegistry.effectFor('runtime', contract),
 * which preserves caller credentials. Runtime refusals/upstream failures pass
 * through untouched; mappings/operations keep honest status/refusal fields.
 */
export class ScheduleExecutorsService extends Context.Service<
    ScheduleExecutorsService,
    ScheduleExecutorsServiceShape
>()('bff/ScheduleExecutorsService') {
    static readonly live = class ScheduleExecutorsServiceImpl implements ScheduleExecutorsServiceShape {
        status(
            _serviceId: string,
            scheduleId: string,
            query: ScheduleExecutorStatusQuery
        ): ReturnType<ScheduleExecutorsServiceShape['status']> {
            return Effect.gen({ self: this }, function* () {
                const executors = yield* runtimeExecutors()
                const state = yield* executors.status({
                    params: { scheduleId },
                    query,
                })
                return preserveScheduleExecutorState(state)
            })
        }

        operations(
            _serviceId: string,
            scheduleId: string,
            query: ScheduleExecutorOperationsQuery
        ): ReturnType<ScheduleExecutorsServiceShape['operations']> {
            return Effect.gen(function* () {
                const executors = yield* runtimeExecutors()
                const list = yield* executors.operations({
                    params: { scheduleId },
                    query,
                })
                return {
                    ...list,
                    data: list.data.map(preserveScheduleExecutorOperation),
                }
            })
        }

        configure(
            _serviceId: string,
            scheduleId: string,
            body: ScheduleExecutorConfigureBody
        ): ReturnType<ScheduleExecutorsServiceShape['configure']> {
            return Effect.gen(function* () {
                const executors = yield* runtimeExecutors()
                const result = yield* executors.configure({
                    params: { scheduleId },
                    body,
                })
                return preserveScheduleExecutorMutationResult(result)
            })
        }

        update(
            _serviceId: string,
            scheduleId: string,
            body: ScheduleExecutorUpdateBody
        ): ReturnType<ScheduleExecutorsServiceShape['update']> {
            return Effect.gen(function* () {
                const executors = yield* runtimeExecutors()
                const result = yield* executors.update({
                    params: { scheduleId },
                    body,
                })
                return preserveScheduleExecutorMutationResult(result)
            })
        }

        suspend(
            _serviceId: string,
            scheduleId: string,
            body: ScheduleExecutorActionBody
        ): ReturnType<ScheduleExecutorsServiceShape['suspend']> {
            return Effect.gen(function* () {
                const executors = yield* runtimeExecutors()
                const result = yield* executors.suspend({
                    params: { scheduleId },
                    body,
                })
                return preserveScheduleExecutorMutationResult(result)
            })
        }

        resume(
            _serviceId: string,
            scheduleId: string,
            body: ScheduleExecutorActionBody
        ): ReturnType<ScheduleExecutorsServiceShape['resume']> {
            return Effect.gen(function* () {
                const executors = yield* runtimeExecutors()
                const result = yield* executors.resume({
                    params: { scheduleId },
                    body,
                })
                return preserveScheduleExecutorMutationResult(result)
            })
        }

        trigger(
            _serviceId: string,
            scheduleId: string,
            body: ScheduleExecutorActionBody
        ): ReturnType<ScheduleExecutorsServiceShape['trigger']> {
            return Effect.gen(function* () {
                const executors = yield* runtimeExecutors()
                const result = yield* executors.trigger({
                    params: { scheduleId },
                    body,
                })
                return preserveScheduleExecutorMutationResult(result)
            })
        }

        sync(
            _serviceId: string,
            scheduleId: string,
            body: ScheduleExecutorActionBody
        ): ReturnType<ScheduleExecutorsServiceShape['sync']> {
            return Effect.gen(function* () {
                const executors = yield* runtimeExecutors()
                const result = yield* executors.sync({
                    params: { scheduleId },
                    body,
                })
                return preserveScheduleExecutorMutationResult(result)
            })
        }

        delete(
            _serviceId: string,
            scheduleId: string,
            query: ScheduleExecutorDeleteQuery
        ): ReturnType<ScheduleExecutorsServiceShape['delete']> {
            return Effect.gen(function* () {
                const executors = yield* runtimeExecutors()
                const result = yield* executors.delete({
                    params: { scheduleId },
                    query,
                })
                return preserveScheduleExecutorMutationResult(result)
            })
        }
    }
}
