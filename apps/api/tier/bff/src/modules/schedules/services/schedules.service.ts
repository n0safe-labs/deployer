import { Context, Effect } from 'effect'

import type {
    ServiceSchedule,
    ServiceScheduleCreateInput,
    ServiceScheduleListRow,
    ServiceScheduleRun,
    ServiceScheduleRunDetail,
    ServiceScheduleRunLogs,
    ServiceScheduleUpdateInput,
    ServiceScheduleValidateInput,
    ServiceScheduleValidation,
} from '@deployer/bff-contracts'
import { scheduleContract as runtimeScheduleContract } from '@deployer/runtime-contracts'

import { SchedulesClientsPort } from '../schedules.clients.port'

/** The typed runtime client, resolved per call so a restarted client is picked up. */
function runtimeSchedules() {
    return Effect.gen(function* () {
        const clients = yield* SchedulesClientsPort
        return clients.bindEffect('runtime', runtimeScheduleContract)
    })
}

export type SchedulesServiceShape = {
    readonly list: (
        serviceId: string
    ) => Effect.Effect<
        { items: ServiceScheduleListRow[] },
        unknown,
        SchedulesClientsPort
    >
    readonly create: (
        serviceId: string,
        input: ServiceScheduleCreateInput
    ) => Effect.Effect<ServiceSchedule, unknown, SchedulesClientsPort>
    readonly update: (
        serviceId: string,
        scheduleId: string,
        input: ServiceScheduleUpdateInput
    ) => Effect.Effect<ServiceSchedule, unknown, SchedulesClientsPort>
    readonly remove: (
        serviceId: string,
        scheduleId: string
    ) => Effect.Effect<{ deleted: true }, unknown, SchedulesClientsPort>
    readonly runs: (
        serviceId: string,
        scheduleId: string,
        limit: number
    ) => Effect.Effect<
        { data: ServiceScheduleRun[] },
        unknown,
        SchedulesClientsPort
    >
    readonly runNow: (
        serviceId: string,
        scheduleId: string
    ) => Effect.Effect<ServiceScheduleRun, unknown, SchedulesClientsPort>
    readonly validate: (
        serviceId: string,
        input: ServiceScheduleValidateInput
    ) => Effect.Effect<ServiceScheduleValidation, unknown, SchedulesClientsPort>
    readonly pause: (
        serviceId: string,
        scheduleId: string,
        input: { readonly reason?: string }
    ) => Effect.Effect<ServiceSchedule, unknown, SchedulesClientsPort>
    readonly resume: (
        serviceId: string,
        scheduleId: string
    ) => Effect.Effect<ServiceSchedule, unknown, SchedulesClientsPort>
    readonly run: (
        serviceId: string,
        scheduleId: string,
        runId: string
    ) => Effect.Effect<ServiceScheduleRunDetail, unknown, SchedulesClientsPort>
    readonly runLogs: (
        serviceId: string,
        scheduleId: string,
        runId: string,
        query: { readonly afterSequence?: number; readonly limit: number }
    ) => Effect.Effect<ServiceScheduleRunLogs, unknown, SchedulesClientsPort>
}

/**
 * The console's schedules tab, forwarded to the runtime.
 *
 * The runtime owns every rule: cron/interval validation, the overlap policy, the swarm refusal and
 * the run history. The BFF adds only the screen shape — the service is in the path and the list row
 * carries its last run — and never re-implements a decision.
 *
 * `trigger` is not forwarded: that is the signed system-actor door, not a browser action.
 */
export class SchedulesService extends Context.Service<
    SchedulesService,
    SchedulesServiceShape
>()('bff/SchedulesService') {
    static readonly live = class SchedulesServiceImpl {
        list(serviceId: string): ReturnType<SchedulesServiceShape['list']> {
            return Effect.gen(function* () {
                const schedules = yield* runtimeSchedules()
                const rows = yield* schedules.list({
                    query: { serviceId },
                })
                const items = yield* Effect.forEach(
                    rows.data,
                    (row) =>
                        Effect.gen(function* () {
                            const runs = yield* schedules.listRuns({
                                params: { id: row.id },
                                query: { limit: 1 },
                            })
                            return {
                                ...row,
                                paused: row.pausedAt !== null,
                                lastRun: runs.data[0] ?? null,
                            }
                        }),
                    { concurrency: 4 }
                )
                return { items }
            })
        }

        create(
            serviceId: string,
            input: ServiceScheduleCreateInput
        ): ReturnType<SchedulesServiceShape['create']> {
            return Effect.gen(function* () {
                const schedules = yield* runtimeSchedules()
                return yield* schedules.create({ ...input, serviceId })
            })
        }

        update(
            _serviceId: string,
            scheduleId: string,
            input: ServiceScheduleUpdateInput
        ): ReturnType<SchedulesServiceShape['update']> {
            return Effect.gen(function* () {
                const schedules = yield* runtimeSchedules()
                return yield* schedules.update({
                    params: { id: scheduleId },
                    body: input,
                })
            })
        }

        remove(
            _serviceId: string,
            scheduleId: string
        ): ReturnType<SchedulesServiceShape['remove']> {
            return Effect.gen(function* () {
                const schedules = yield* runtimeSchedules()
                return yield* schedules.delete({ params: { id: scheduleId } })
            })
        }

        runs(
            _serviceId: string,
            scheduleId: string,
            limit: number
        ): ReturnType<SchedulesServiceShape['runs']> {
            return Effect.gen(function* () {
                const schedules = yield* runtimeSchedules()
                return yield* schedules.listRuns({
                    params: { id: scheduleId },
                    query: { limit },
                })
            })
        }

        runNow(
            _serviceId: string,
            scheduleId: string
        ): ReturnType<SchedulesServiceShape['runNow']> {
            return Effect.gen(function* () {
                const schedules = yield* runtimeSchedules()
                return yield* schedules.runNow({ params: { id: scheduleId } })
            })
        }

        validate(
            _serviceId: string,
            input: ServiceScheduleValidateInput
        ): ReturnType<SchedulesServiceShape['validate']> {
            return Effect.gen(function* () {
                const schedules = yield* runtimeSchedules()
                return yield* schedules.validate(input)
            })
        }

        pause(
            _serviceId: string,
            scheduleId: string,
            input: { readonly reason?: string }
        ): ReturnType<SchedulesServiceShape['pause']> {
            return Effect.gen(function* () {
                const schedules = yield* runtimeSchedules()
                return yield* schedules.pause({
                    params: { id: scheduleId },
                    body: input,
                })
            })
        }

        resume(
            _serviceId: string,
            scheduleId: string
        ): ReturnType<SchedulesServiceShape['resume']> {
            return Effect.gen(function* () {
                const schedules = yield* runtimeSchedules()
                return yield* schedules.resume({
                    params: { id: scheduleId },
                })
            })
        }

        run(
            _serviceId: string,
            scheduleId: string,
            runId: string
        ): ReturnType<SchedulesServiceShape['run']> {
            return Effect.gen(function* () {
                const schedules = yield* runtimeSchedules()
                return yield* schedules.getRun({
                    params: { id: scheduleId, runId },
                })
            })
        }

        runLogs(
            _serviceId: string,
            scheduleId: string,
            runId: string,
            query: { readonly afterSequence?: number; readonly limit: number }
        ): ReturnType<SchedulesServiceShape['runLogs']> {
            return Effect.gen(function* () {
                const schedules = yield* runtimeSchedules()
                return yield* schedules.runLogs({
                    params: { id: scheduleId, runId },
                    query: {
                        ...(query.afterSequence === undefined
                            ? {}
                            : { afterSequence: query.afterSequence }),
                        limit: query.limit,
                    },
                })
            })
        }
    }
}
