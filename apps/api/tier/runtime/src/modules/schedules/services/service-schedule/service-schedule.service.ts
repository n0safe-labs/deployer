import { Context, Effect } from 'effect'

import { decideOverlap, nextRunAt } from '@deployer/capabilities'
import type { EffectHost } from '@deployer/nest-effect'
import {
    type ScheduleStepDefinition,
    type ScheduleStepResult,
} from '@deployer/schema/global/runtime/schedule'
import {
    ProjectAccessQueryFailed,
} from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import {
    ProjectAccessDenied,
    ProjectNotFound,
} from '@deployer/shared/core/modules/project/services/project-access.service'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../core/runtime.errors'
import {
    ServiceScheduleRepository,
    type ServiceSchedule,
    type ServiceScheduleRun,
    type ServiceScheduleRunAttempt,
    type ServiceScheduleRunLog,
    type ServiceScheduleRunStatus,
    type ServiceScheduleRunTrigger,
} from '../../repositories/service-schedule.repository'
import { ServiceScheduleRunner } from '../service-schedule-runner/service-schedule-runner.service'
import { ServiceScheduleWakeup } from '../service-schedule-wakeup.service'

import type { ServiceScheduleRepositoryRequirements } from '../../repositories/service-schedule.repository'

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
    /** Set while an operator holds the schedule; a paused schedule never fires. */
    readonly pausedAt: string | null
    /** Who paused it, plus the optional reason; null while running. */
    readonly pausedBy: string | null
    readonly missedRunPolicy: 'skip' | 'run_once'
    /** Delay before a retry, doubled per attempt and capped by the executor. */
    readonly retryBackoffSeconds: number
    readonly timeoutSeconds: number
    readonly ttlSeconds: number
    readonly rowVersion: number
    /** The parser's refusal sentence when the expression cannot be read; null otherwise. */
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
    /** The account that asked for a manual run; null for a clock/webhook run. */
    readonly actor: string | null
    /** The occurrence this run consumed; null for a manual/peer run. */
    readonly scheduledFor: string | null
    readonly attempt: number
    readonly hasLogs: boolean
    readonly startedAt: string | null
    readonly finishedAt: string | null
    readonly exitCode: number | null
    readonly containerId: string | null
    readonly error: string | null
    /** Per-step outcomes in execution order; null for single-command runs. */
    readonly stepResults: ScheduleStepResult[] | null
    readonly createdAt: string
}

export type ServiceScheduleRunAttemptView = {
    readonly id: string
    readonly runId: string
    readonly stepName: string
    readonly attempt: number
    readonly status: ServiceScheduleRunAttempt['status']
    readonly exitCode: number | null
    readonly containerId: string | null
    readonly error: string | null
    readonly startedAt: string | null
    readonly finishedAt: string | null
    readonly createdAt: string
}

export type ServiceScheduleRunDetailView = {
    readonly run: ServiceScheduleRunView
    readonly attempts: ServiceScheduleRunAttemptView[]
}

export type ServiceScheduleRunLogView = {
    readonly sequence: number
    readonly stepName: string
    readonly attempt: number
    readonly stream: ServiceScheduleRunLog['stream']
    readonly chunk: string
    readonly truncated: boolean
    readonly createdAt: string
}

export type ServiceScheduleRunLogsView = {
    readonly data: ServiceScheduleRunLogView[]
    readonly nextSequence: number | null
    readonly truncated: boolean
}

export type ServiceScheduleValidationView = {
    readonly valid: boolean
    readonly reason: string | null
    readonly nextRuns: string[]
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
    readonly missedRunPolicy?: 'skip' | 'run_once'
    readonly retryBackoffSeconds?: number
    readonly timeoutSeconds?: number
    readonly ttlSeconds?: number
}

type Requirements =
    | ServiceScheduleRepository
    | ServiceScheduleRepositoryRequirements
    | ServiceScheduleRunner
    | EffectHost
    | ServiceScheduleWakeup

export type ServiceScheduleServiceShape = {
    readonly list: (input: {
        readonly serviceId: string
        readonly requesterId: string
    }) => Effect.Effect<ServiceScheduleView[], unknown, Requirements>
    /**
     * Workload-facing read of the service's own schedules. `serviceId` comes from
     * the verified workload token, so there is no requester/access check here and
     * no schedule write path. Durable one-shot jobs live in the app jobs queue.
     */
    readonly listForWorkload: (
        serviceId: string
    ) => Effect.Effect<
        ServiceScheduleView[],
        unknown,
        ServiceScheduleRepository | ServiceScheduleRepositoryRequirements
    >
    /**
     * Workload-facing read of recent runs for one of the service's schedules.
     * A schedule belonging to another service answers NotFound rather than leaking
     * existence across services. This read never starts or mutates a run.
     */
    readonly listRunsForWorkload: (input: {
        readonly serviceId: string
        readonly scheduleId: string
        readonly limit: number
    }) => Effect.Effect<
        ServiceScheduleRunView[],
        unknown,
        ServiceScheduleRepository | ServiceScheduleRepositoryRequirements
    >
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
            readonly missedRunPolicy?: 'skip' | 'run_once'
            readonly retryBackoffSeconds?: number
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
    /** One run with its attempt ledger; the run must belong to this schedule. */
    readonly getRun: (input: {
        readonly id: string
        readonly runId: string
        readonly requesterId: string
    }) => Effect.Effect<ServiceScheduleRunDetailView, unknown, Requirements>
    readonly listRunLogs: (input: {
        readonly id: string
        readonly runId: string
        readonly afterSequence: number
        readonly limit: number
        readonly requesterId: string
    }) => Effect.Effect<ServiceScheduleRunLogsView, unknown, Requirements>
    /** Preview an expression with the same parser the clock uses. */
    readonly validate: (input: {
        readonly kind: 'cron' | 'interval'
        readonly expression: string
        readonly timezone?: string
    }) => Effect.Effect<ServiceScheduleValidationView>
    /** Hold the clock; a paused schedule refuses a manual run until it resumes. */
    readonly pause: (input: {
        readonly id: string
        readonly reason?: string
        readonly requesterId: string
    }) => Effect.Effect<ServiceScheduleView, unknown, Requirements>
    readonly resume: (input: {
        readonly id: string
        readonly requesterId: string
    }) => Effect.Effect<ServiceScheduleView, unknown, Requirements>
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

function toProjectAccessQueryFailed(
    cause: unknown
): ProjectAccessQueryFailed {
    const message =
        cause instanceof Error
            ? cause.message
            : typeof cause === 'object' && cause !== null && '_tag' in cause
              ? String(cause._tag)
              : String(cause)
    return new ProjectAccessQueryFailed({ message, cause })
}

function assertProjectAccess(
    peerReads: PeerReads | undefined,
    projectId: string,
    requesterId: string,
    allowedRoles: readonly string[]
): Effect.Effect<
    void,
    ProjectAccessQueryFailed | ProjectNotFound | ProjectAccessDenied
> {
    return Effect.gen(function* () {
        const peer = yield* requirePeerReads(peerReads).pipe(
            Effect.mapError(toProjectAccessQueryFailed)
        )
        const { access } = yield* peer
            .call('project', projectInternalReadsContract, (client) =>
                client.projectAccess({ projectId, actorId: requesterId })
            )
            .pipe(Effect.mapError(toProjectAccessQueryFailed))
        if (access === null) {
            return yield* new ProjectNotFound({ projectId })
        }
        const role =
            access.ownerId === requesterId ? 'owner' : access.collaboratorRole
        if (role === null || !allowedRoles.includes(role)) {
            return yield* new ProjectAccessDenied({
                message: 'You do not have permission to perform this action',
                projectId,
            })
        }
    })
}

function toView(schedule: ServiceSchedule): ServiceScheduleView {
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
        pausedAt: schedule.pausedAt?.toISOString() ?? null,
        pausedBy: schedule.pausedBy,
        missedRunPolicy: schedule.missedRunPolicy,
        retryBackoffSeconds: schedule.retryBackoffSeconds,
        timeoutSeconds: schedule.timeoutSeconds,
        ttlSeconds: schedule.ttlSeconds,
        rowVersion: schedule.rowVersion,
        // The screen shows the parser's own sentence instead of guessing why it is null.
        refusal: next.ok ? null : next.reason,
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
        actor: run.actor,
        scheduledFor: run.scheduledFor?.toISOString() ?? null,
        attempt: run.attempt,
        hasLogs: run.hasLogs,
        startedAt: run.startedAt?.toISOString() ?? null,
        finishedAt: run.finishedAt?.toISOString() ?? null,
        exitCode: run.exitCode,
        containerId: run.containerId,
        error: run.error,
        stepResults: run.stepResults,
        createdAt: run.createdAt.toISOString(),
    }
}

function toAttemptView(
    attempt: ServiceScheduleRunAttempt
): ServiceScheduleRunAttemptView {
    return {
        id: attempt.id,
        runId: attempt.runId,
        stepName: attempt.stepName,
        attempt: attempt.attempt,
        status: attempt.status,
        exitCode: attempt.exitCode,
        containerId: attempt.containerId,
        error: attempt.error,
        startedAt: attempt.startedAt?.toISOString() ?? null,
        finishedAt: attempt.finishedAt?.toISOString() ?? null,
        createdAt: attempt.createdAt.toISOString(),
    }
}

function toLogView(log: ServiceScheduleRunLog): ServiceScheduleRunLogView {
    return {
        sequence: log.sequence,
        stepName: log.stepName,
        attempt: log.attempt,
        stream: log.stream,
        chunk: log.chunk,
        truncated: log.truncated,
        createdAt: log.createdAt.toISOString(),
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
        constructor(private readonly peer?: PeerReads) {}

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
            ServiceScheduleRepository | ServiceScheduleRepositoryRequirements
        > {
            const peerReads = this.peer
            return Effect.gen(function* () {
                const schedules = yield* ServiceScheduleRepository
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
                yield* assertProjectAccess(
                    peerReads,
                    projectId,
                    requesterId,
                    roles
                )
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
            ServiceScheduleRepository | ServiceScheduleRepositoryRequirements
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
            ServiceScheduleRepository | ServiceScheduleRepositoryRequirements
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
                return rows.map((row) => toView(row))
            })
        }

        listForWorkload(
            serviceId: string
        ): ReturnType<ServiceScheduleServiceShape['listForWorkload']> {
            return Effect.gen(function* () {
                const schedules = yield* ServiceScheduleRepository
                const rows = yield* schedules.list(serviceId).pipe(Effect.orDie)
                return rows
                    .filter((row) => row.serviceId === serviceId)
                    .map((row) => toView(row))
            })
        }

        listRunsForWorkload(
            input: Parameters<
                ServiceScheduleServiceShape['listRunsForWorkload']
            >[0]
        ): ReturnType<ServiceScheduleServiceShape['listRunsForWorkload']> {
            return Effect.gen(function* () {
                const schedules = yield* ServiceScheduleRepository
                const schedule = yield* schedules
                    .find(input.scheduleId)
                    .pipe(Effect.orDie)
                if (schedule?.serviceId !== input.serviceId) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Schedule '${input.scheduleId}' not found`,
                        })
                    )
                }
                const runs = yield* schedules
                    .listRuns(input.scheduleId, input.limit)
                    .pipe(Effect.orDie)
                return runs.map(toRunView)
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
                        missedRunPolicy: body.missedRunPolicy ?? 'run_once',
                        retryBackoffSeconds: body.retryBackoffSeconds ?? 0,
                        timeoutSeconds: body.timeoutSeconds ?? 600,
                        ttlSeconds: body.ttlSeconds ?? 3600,
                    })
                    .pipe(Effect.orDie)
                // The clock may be asleep until the previous earliest occurrence. Publishing after
                // the row is committed is what makes a new schedule run on time, not on the old
                // schedule's deadline.
                const wakeup = yield* ServiceScheduleWakeup
                yield* wakeup.publish()
                return toView(created)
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
                return toView(updated)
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

        getRun(
            input: Parameters<ServiceScheduleServiceShape['getRun']>[0]
        ): ReturnType<ServiceScheduleServiceShape['getRun']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.loadForRead(input.id, input.requesterId)
                const schedules = yield* ServiceScheduleRepository
                const run = yield* schedules
                    .findRun(input.id, input.runId)
                    .pipe(Effect.orDie)
                if (run === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Run '${input.runId}' not found for schedule '${input.id}'`,
                        })
                    )
                }
                const attempts = yield* schedules
                    .listRunAttempts(run.id)
                    .pipe(Effect.orDie)
                return {
                    run: toRunView(run),
                    attempts: attempts.map(toAttemptView),
                }
            })
        }

        listRunLogs(
            input: Parameters<ServiceScheduleServiceShape['listRunLogs']>[0]
        ): ReturnType<ServiceScheduleServiceShape['listRunLogs']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.loadForRead(input.id, input.requesterId)
                const schedules = yield* ServiceScheduleRepository
                // The run must belong to this schedule; listing by run id alone would
                // let a caller read another schedule's output through a guessed id.
                const run = yield* schedules
                    .findRun(input.id, input.runId)
                    .pipe(Effect.orDie)
                if (run === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Run '${input.runId}' not found for schedule '${input.id}'`,
                        })
                    )
                }
                const logs = yield* schedules
                    .listRunLogs(run.id, {
                        afterSequence: input.afterSequence,
                        limit: input.limit,
                    })
                    .pipe(Effect.orDie)
                const data = logs.data.map(toLogView)
                return {
                    data,
                    nextSequence:
                        data.length === 0
                            ? null
                            : (data[data.length - 1]?.sequence ?? null),
                    truncated: logs.truncated,
                }
            })
        }

        validate(
            input: Parameters<ServiceScheduleServiceShape['validate']>[0]
        ): ReturnType<ServiceScheduleServiceShape['validate']> {
            const timezone = input.timezone ?? 'UTC'
            const spec = {
                kind: input.kind,
                expression: input.expression,
                timezone,
            }
            const nextRuns: string[] = []
            let after = new Date()
            for (let index = 0; index < 5; index += 1) {
                const next = nextRunAt(spec, after)
                if (!next.ok) {
                    return Effect.succeed(
                        index === 0
                            ? {
                                  valid: false,
                                  reason: next.reason,
                                  nextRuns: [],
                              }
                            : { valid: true, reason: null, nextRuns }
                    )
                }
                nextRuns.push(next.at.toISOString())
                after = next.at
            }
            return Effect.succeed({ valid: true, reason: null, nextRuns })
        }

        pause(
            input: Parameters<ServiceScheduleServiceShape['pause']>[0]
        ): ReturnType<ServiceScheduleServiceShape['pause']> {
            return Effect.gen({ self: this }, function* () {
                const current = yield* this.loadForWrite(
                    input.id,
                    input.requesterId
                )
                if (current.pausedAt !== null) return toView(current)

                const schedules = yield* ServiceScheduleRepository
                const paused = yield* schedules
                    .pause(input.id, {
                        actor: input.requesterId,
                        reason: input.reason ?? null,
                        now: new Date(),
                    })
                    .pipe(Effect.orDie)
                if (paused === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Schedule '${input.id}' not found`,
                        })
                    )
                }
                const wakeup = yield* ServiceScheduleWakeup
                yield* wakeup.publish()
                return toView(paused)
            })
        }

        resume(
            input: Parameters<ServiceScheduleServiceShape['resume']>[0]
        ): ReturnType<ServiceScheduleServiceShape['resume']> {
            return Effect.gen({ self: this }, function* () {
                const current = yield* this.loadForWrite(
                    input.id,
                    input.requesterId
                )
                if (current.pausedAt === null) return toView(current)

                const schedules = yield* ServiceScheduleRepository
                const resumed = yield* schedules
                    .resume(input.id, new Date())
                    .pipe(Effect.orDie)
                if (resumed === null) {
                    return yield* Effect.fail(
                        new RuntimeNotFound({
                            reason: `Schedule '${input.id}' not found`,
                        })
                    )
                }
                // The clock excluded this schedule while it was paused; wake it so the
                // resumed occurrence is evaluated now rather than at the old deadline.
                const wakeup = yield* ServiceScheduleWakeup
                yield* wakeup.publish()
                return toView(resumed)
            })
        }

        runNow(
            input: Parameters<ServiceScheduleServiceShape['runNow']>[0]
        ): ReturnType<ServiceScheduleServiceShape['runNow']> {
            const peerReads = this.peer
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
                    yield* assertProjectAccess(
                        peerReads,
                        projectId,
                        input.requesterId,
                        WRITE_ROLES
                    )
                }

                if (found.pausedAt !== null) {
                    // A paused schedule never fires: the clock excludes it and the
                    // manual door refuses it rather than silently starting work.
                    return yield* Effect.fail(
                        new RuntimeInvalid({
                            reason: `schedule_paused: '${found.name}' is paused${found.pausedBy === null ? '' : ` by ${found.pausedBy}`}; resume it before running`,
                        })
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
                            actor: input.requesterId,
                            // A manual run is not an occurrence: it consumes no slot.
                            scheduledFor: null,
                            attempt: 1,
                        })
                        .pipe(Effect.orDie)
                    if (skipped === null) {
                        return yield* Effect.fail(
                            new RuntimeConflict({
                                reason: 'The run slot was already claimed; refresh and retry',
                            })
                        )
                    }
                    // The run row is the schedule's anchor; a peer's clock must recompute.
                    const wakeup = yield* ServiceScheduleWakeup
                    yield* wakeup.publish()
                    return toRunView(skipped)
                }

                const runner = yield* ServiceScheduleRunner
                const run = yield* runner.startRun({
                    scheduleId: found.id,
                    trigger: input.trigger,
                    actor: input.requesterId,
                    // A manual run is not an occurrence: it consumes no slot.
                    scheduledFor: null,
                    ...(overlap.action === 'replace'
                        ? { replaceRunId: overlap.runId }
                        : {}),
                })
                if (run === null) {
                    return yield* Effect.fail(
                        new RuntimeConflict({
                            reason: 'The run slot was already claimed; refresh and retry',
                        })
                    )
                }
                const wakeup = yield* ServiceScheduleWakeup
                yield* wakeup.publish()
                return toRunView(run)
            })
        }
    }
}
