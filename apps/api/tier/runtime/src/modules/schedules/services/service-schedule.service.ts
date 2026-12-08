import { Context, Effect } from 'effect'

import { decideOverlap, nextRunAt } from '@deployer/capabilities'
import type { EffectHost } from '@deployer/nest-effect'
import {
    type ScheduleStepDefinition,
    type ScheduleStepResult,
} from '@deployer/nest-schema/global/runtime/schedule'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../core/runtime.errors'
import {
    ServiceScheduleRepository,
    type ServiceSchedule,
    type ServiceScheduleRun,
    type ServiceScheduleRunStatus,
    type ServiceScheduleRunTrigger,
} from '../repositories/service-schedule.repository'

import { ServiceScheduleRunner } from './service-schedule-runner.service'
import { ServiceScheduleWakeup } from './service-schedule-wakeup.service'

import type { ServiceScheduleRepositoryRequirements } from '../repositories/service-schedule.repository'

/** The wire shape: dates as ISO strings, plus the occurrence the server computed. */
export type ServiceScheduleView = {
    readonly id: string
    readonly serviceId: string
    readonly name: string
    readonly enabled: boolean
    readonly kind: 'cron' | 'interval'
    readonly expression: string
    readonly timezone: string
    readonly overlap: 'skip' | 'allow' | 'replace'
    /** Null when the schedule is defined by `steps`. */
    readonly command: string | null
    /** Ordered steps; null means the single `command` is the whole schedule. */
    readonly steps: ScheduleStepDefinition[] | null
    readonly retries: number
    readonly timeoutSeconds: number
    readonly ttlSeconds: number
    readonly rowVersion: number
    /** Kept for wire compatibility: schedules run on a lone engine and on Swarm alike, so nothing refuses them here. */
    readonly refusal: string | null
    readonly nextRunAt: string | null
    readonly createdAt: string
    readonly updatedAt: string
}

export type ServiceScheduleRunView = {
    readonly id: string
    readonly scheduleId: string
    readonly status: ServiceScheduleRunStatus
    readonly trigger: ServiceScheduleRunTrigger
    readonly startedAt: string | null
    readonly finishedAt: string | null
    readonly exitCode: number | null
    readonly containerId: string | null
    readonly error: string | null
    /** Per-step outcomes in execution order; null for single-command runs. */
    readonly stepResults: ScheduleStepResult[] | null
    readonly createdAt: string
}

export type ScheduleWriteBody = {
    readonly name?: string
    readonly enabled?: boolean
    readonly kind?: 'cron' | 'interval'
    readonly expression?: string
    readonly timezone?: string
    readonly overlap?: 'skip' | 'allow' | 'replace'
    readonly command?: string
    readonly steps?: readonly ScheduleStepDefinition[]
    readonly retries?: number
    readonly timeoutSeconds?: number
    readonly ttlSeconds?: number
}

type Requirements =
    | ServiceScheduleRepository
    | ServiceScheduleRepositoryRequirements
    | ServiceScheduleRunner
    | EffectHost
    | ProjectAccessService
    | ProjectAccessRepository
    | ServiceScheduleWakeup

export type ServiceScheduleServiceShape = {
    readonly list: (input: {
        readonly serviceId: string
        readonly requesterId: string
    }) => Effect.Effect<ServiceScheduleView[], unknown, Requirements>
    readonly create: (input: {
        readonly serviceId: string
        readonly body: {
            readonly name: string
            readonly kind: 'cron' | 'interval'
            readonly expression: string
            readonly command?: string
            readonly steps?: readonly ScheduleStepDefinition[]
            readonly enabled?: boolean
            readonly timezone?: string
            readonly overlap?: 'skip' | 'allow' | 'replace'
            readonly retries?: number
            readonly timeoutSeconds?: number
            readonly ttlSeconds?: number
        }
        readonly requesterId: string
    }) => Effect.Effect<ServiceScheduleView, unknown, Requirements>
    readonly update: (input: {
        readonly id: string
        readonly body: ScheduleWriteBody & {
            readonly expectedRowVersion: number
        }
        readonly requesterId: string
    }) => Effect.Effect<ServiceScheduleView, unknown, Requirements>
    readonly remove: (input: {
        readonly id: string
        readonly requesterId: string
    }) => Effect.Effect<void, unknown, Requirements>
    readonly listRuns: (input: {
        readonly id: string
        readonly limit: number
        readonly requesterId: string
    }) => Effect.Effect<ServiceScheduleRunView[], unknown, Requirements>
    /**
     * Run once, now, on this replica. A manual run is not an occurrence: it does not move
     * the cron anchor, and the overlap policy still applies.
     */
    readonly runNow: (input: {
        readonly id: string
        readonly trigger: ServiceScheduleRunTrigger
        /** Null for a system/peer call, which has no user to check membership for. */
        readonly requesterId: string | null
    }) => Effect.Effect<ServiceScheduleRunView, unknown, Requirements>
}

const READ_ROLES = ['owner', 'maintainer', 'deployer', 'member'] as const
const WRITE_ROLES = ['owner', 'maintainer', 'deployer'] as const

function toView(
    schedule: ServiceSchedule,
    refusal: string | null
): ServiceScheduleView {
    const next = nextRunAt(
        {
            kind: schedule.kind,
            expression: schedule.expression,
            timezone: schedule.timezone,
        },
        new Date()
    )
    return {
        id: schedule.id,
        serviceId: schedule.serviceId,
        name: schedule.name,
        enabled: schedule.enabled,
        kind: schedule.kind,
        expression: schedule.expression,
        timezone: schedule.timezone,
        overlap: schedule.overlap,
        command: schedule.command,
        steps: schedule.steps,
        retries: schedule.retries,
        timeoutSeconds: schedule.timeoutSeconds,
        ttlSeconds: schedule.ttlSeconds,
        rowVersion: schedule.rowVersion,
        refusal,
        nextRunAt: next.ok ? next.at.toISOString() : null,
        createdAt: schedule.createdAt.toISOString(),
        updatedAt: schedule.updatedAt.toISOString(),
    }
}

function toRunView(run: ServiceScheduleRun): ServiceScheduleRunView {
    return {
        id: run.id,
        scheduleId: run.scheduleId,
        status: run.status,
        trigger: run.trigger,
        startedAt: run.startedAt?.toISOString() ?? null,
        finishedAt: run.finishedAt?.toISOString() ?? null,
        exitCode: run.exitCode,
        containerId: run.containerId,
        error: run.error,
        stepResults: run.stepResults,
        createdAt: run.createdAt.toISOString(),
    }
}

/** Refuse an expression the runner could never place on the clock. */
function validateExpression(input: {
    readonly kind: 'cron' | 'interval'
    readonly expression: string
    readonly timezone: string
}): void {
    const next = nextRunAt(
        {
            kind: input.kind,
            expression: input.expression,
            timezone: input.timezone,
        },
        new Date()
    )
    if (!next.ok) {
        throw new RuntimeInvalid({ reason: next.reason })
    }
}

export class ServiceScheduleService extends Context.Service<
    ServiceScheduleService,
    ServiceScheduleServiceShape
>()('runtime/ServiceScheduleService') {
    static readonly live = class ServiceScheduleServiceImpl implements ServiceScheduleServiceShape {
        /**
         * The service's project decided the caller's role, through the shared ownership +
         * collaborator rule — the runtime cannot see the project tier's rows itself.
         */
        private assertAccess(
            serviceId: string,
            requesterId: string,
            roles: readonly (typeof READ_ROLES)[number][]
        ): Effect.Effect<
            string,
            unknown,
            | ServiceScheduleRepository
            | ServiceScheduleRepositoryRequirements
            | ProjectAccessService
            | ProjectAccessRepository
        > {
            return Effect.gen(function* () {
                const schedules = yield* ServiceScheduleRepository
                const access = yield* ProjectAccessService
                const projectId = yield* schedules
                    .findServiceProject(serviceId)
                    .pipe(Effect.orDie)
                if (projectId === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Service '${serviceId}' not found`,
                        })
                    )
                }
                yield* access.assertProjectAccess(projectId, requesterId, roles)
                return projectId
            })
        }

        /** A mutation names a stored schedule; its project decides the caller's role. */
        private loadForWrite(
            id: string,
            requesterId: string
        ): Effect.Effect<
            ServiceSchedule,
            unknown,
            | ServiceScheduleRepository
            | ServiceScheduleRepositoryRequirements
            | ProjectAccessService
            | ProjectAccessRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const schedules = yield* ServiceScheduleRepository
                const schedule = yield* schedules.find(id).pipe(Effect.orDie)
                if (schedule === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Schedule '${id}' not found`,
                        })
                    )
                }
                yield* this.assertAccess(
                    schedule.serviceId,
                    requesterId,
                    WRITE_ROLES
                )
                return schedule
            })
        }

        private loadForRead(
            id: string,
            requesterId: string
        ): Effect.Effect<
            ServiceSchedule,
            unknown,
            | ServiceScheduleRepository
            | ServiceScheduleRepositoryRequirements
            | ProjectAccessService
            | ProjectAccessRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const schedules = yield* ServiceScheduleRepository
                const schedule = yield* schedules.find(id).pipe(Effect.orDie)
                if (schedule === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Schedule '${id}' not found`,
                        })
                    )
                }
                yield* this.assertAccess(
                    schedule.serviceId,
                    requesterId,
                    READ_ROLES
                )
                return schedule
            })
        }

        list(
            input: Parameters<ServiceScheduleServiceShape['list']>[0]
        ): ReturnType<ServiceScheduleServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.assertAccess(
                    input.serviceId,
                    input.requesterId,
                    READ_ROLES
                )
                const schedules = yield* ServiceScheduleRepository
                const rows = yield* schedules
                    .list(input.serviceId)
                    .pipe(Effect.orDie)
                return rows.map((row) => toView(row, null))
            })
        }

        create(
            input: Parameters<ServiceScheduleServiceShape['create']>[0]
        ): ReturnType<ServiceScheduleServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const { body } = input
                yield* this.assertAccess(
                    input.serviceId,
                    input.requesterId,
                    WRITE_ROLES
                )
                const timezone = body.timezone ?? 'UTC'
                try {
                    validateExpression({
                        kind: body.kind,
                        expression: body.expression,
                        timezone,
                    })
                } catch (error) {
                    return yield* Effect.fail(error)
                }
                const schedules = yield* ServiceScheduleRepository
                const existing = yield* schedules
                    .findByName(input.serviceId, body.name)
                    .pipe(Effect.orDie)
                if (existing !== null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: `Schedule '${body.name}' already exists for this service`,
                        })
                    )
                }

                const created = yield* schedules
                    .create({
                        serviceId: input.serviceId,
                        name: body.name,
                        enabled: body.enabled ?? true,
                        kind: body.kind,
                        expression: body.expression,
                        timezone,
                        overlap: body.overlap ?? 'skip',
                        command: body.command ?? null,
                        steps:
                            body.steps === undefined
                                ? null
                                : body.steps.map((step) => ({
                                      ...step,
                                      command: step.command ?? null,
                                  })),
                        retries: body.retries ?? 0,
                        timeoutSeconds: body.timeoutSeconds ?? 600,
                        ttlSeconds: body.ttlSeconds ?? 3600,
                    })
                    .pipe(Effect.orDie)
                // The clock may be asleep until the previous earliest occurrence. Publishing after
                // the row is committed is what makes a new schedule run on time, not on the old
                // schedule's deadline.
                const wakeup = yield* ServiceScheduleWakeup
                yield* wakeup.publish()
                return toView(created, null)
            })
        }

        update(
            input: Parameters<ServiceScheduleServiceShape['update']>[0]
        ): ReturnType<ServiceScheduleServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const current = yield* this.loadForWrite(
                    input.id,
                    input.requesterId
                )
                const kind = input.body.kind ?? current.kind
                const expression = input.body.expression ?? current.expression
                const timezone = input.body.timezone ?? current.timezone
                try {
                    validateExpression({ kind, expression, timezone })
                } catch (error) {
                    return yield* Effect.fail(error)
                }

                if (input.body.name !== undefined) {
                    const schedules = yield* ServiceScheduleRepository
                    const clash = yield* schedules
                        .findByName(current.serviceId, input.body.name)
                        .pipe(Effect.orDie)
                    if (clash !== null && clash.id !== current.id) {
                        return yield* Effect.fail(
                            new RuntimeConflict({
                                reason: `Schedule '${input.body.name}' already exists for this service`,
                            })
                        )
                    }
                }

                const schedules = yield* ServiceScheduleRepository
                const { steps, ...rest } = input.body
                const updated = yield* schedules
                    .update(input.id, input.body.expectedRowVersion, {
                        ...rest,
                        ...(steps === undefined
                            ? {}
                            : {
                                  steps: steps.map((step) => ({
                                      ...step,
                                      command: step.command ?? null,
                                  })),
                              }),
                    })
                    .pipe(Effect.orDie)
                if (updated === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The schedule changed since it was read; reload it and retry',
                        })
                    )
                }
                const wakeup = yield* ServiceScheduleWakeup
                yield* wakeup.publish()
                return toView(updated, null)
            })
        }

        remove(
            input: Parameters<ServiceScheduleServiceShape['remove']>[0]
        ): ReturnType<ServiceScheduleServiceShape['remove']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.loadForWrite(input.id, input.requesterId)
                const schedules = yield* ServiceScheduleRepository
                yield* schedules.remove(input.id).pipe(Effect.orDie)
                const wakeup = yield* ServiceScheduleWakeup
                yield* wakeup.publish()
            })
        }

        listRuns(
            input: Parameters<ServiceScheduleServiceShape['listRuns']>[0]
        ): ReturnType<ServiceScheduleServiceShape['listRuns']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.loadForRead(input.id, input.requesterId)
                const schedules = yield* ServiceScheduleRepository
                const runs = yield* schedules
                    .listRuns(input.id, input.limit)
                    .pipe(Effect.orDie)
                return runs.map(toRunView)
            })
        }

        runNow(
            input: Parameters<ServiceScheduleServiceShape['runNow']>[0]
        ): ReturnType<ServiceScheduleServiceShape['runNow']> {
            return Effect.gen(function* () {
                const schedules = yield* ServiceScheduleRepository
                const found = yield* schedules.find(input.id).pipe(Effect.orDie)
                if (found === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Schedule '${input.id}' not found`,
                        })
                    )
                }

                if (input.requesterId !== null) {
                    const access = yield* ProjectAccessService
                    const projectId = yield* schedules
                        .findServiceProject(found.serviceId)
                        .pipe(Effect.orDie)
                    if (projectId === null) {
                        return yield* Effect.fail(
                            new RuntimeNotFound({
                                reason: `Service '${found.serviceId}' not found`,
                            })
                        )
                    }
                    yield* access.assertProjectAccess(
                        projectId,
                        input.requesterId,
                        WRITE_ROLES
                    )
                }

                const now = new Date()
                const running = yield* schedules
                    .listRunning(found.id)
                    .pipe(Effect.orDie)
                const overlap = decideOverlap({
                    overlap: found.overlap,
                    running: running[0] ?? null,
                    ttlSeconds: found.ttlSeconds,
                    now,
                })
                if (overlap.action === 'skip') {
                    // A manual request that the policy refused is still recorded: the
                    // history says "asked, skipped, because".
                    const skipped = yield* schedules
                        .createRun({
                            scheduleId: found.id,
                            trigger: input.trigger,
                            status: 'skipped',
                        })
                        .pipe(Effect.orDie)
                    // The run row is the schedule's anchor; a peer's clock must recompute.
                    const wakeup = yield* ServiceScheduleWakeup
                    yield* wakeup.publish()
                    return toRunView(skipped)
                }

                const runner = yield* ServiceScheduleRunner
                const run = yield* runner.startRun({
                    scheduleId: found.id,
                    trigger: input.trigger,
                    ...(overlap.action === 'replace'
                        ? { replaceRunId: overlap.runId }
                        : {}),
                })
                const wakeup = yield* ServiceScheduleWakeup
                yield* wakeup.publish()
                return toRunView(run)
            })
        }
    }
}
