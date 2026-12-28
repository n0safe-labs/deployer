import { randomUUID } from 'node:crypto'

import {
    and,
    asc,
    desc,
    eq,
    gt,
    inArray,
    isNotNull,
    isNull,
    max,
    notInArray,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import { resolveNodeId } from '@deployer/env'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import { localEventOutbox } from '@deployer/schema/global/runtime/runtime'
import {
    serviceScheduleRuns,
    serviceSchedules,
    type ScheduleStepDefinition,
    type ScheduleStepResult,
} from '@deployer/schema/global/runtime/schedule'
import {
    scheduleRunAttempts,
    scheduleRunLogs,
    type ScheduleRunAttemptRow,
    type ScheduleRunLogRow,
} from '@deployer/schema/global/runtime/schedule-run'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'
import {
    DatabasePort,
    databaseTransaction,
    storage,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    PeerReads,
    projectInternalReadsContract,
    requirePeerReads,
} from '@deployer/shared/core/modules/peer-reads/index'

type ScheduleRow = typeof serviceSchedules.$inferSelect
type RunRow = typeof serviceScheduleRuns.$inferSelect

export type ServiceSchedule = {
    readonly id: string
    readonly serviceId: string
    readonly name: string
    readonly enabled: boolean
    readonly kind: 'cron' | 'interval'
    readonly expression: string
    readonly timezone: string
    readonly overlap: 'skip' | 'allow' | 'replace'
    /** Null when the schedule is defined by `steps` instead of one command. */
    readonly command: string | null
    /** Ordered steps; null means the single `command` is the whole schedule. */
    readonly steps: ScheduleStepDefinition[] | null
    readonly retries: number
    /** Set while an operator holds the schedule; a paused schedule never fires. */
    readonly pausedAt: Date | null
    /** Who paused it, plus the optional reason; null while running. */
    readonly pausedBy: string | null
    readonly missedRunPolicy: 'skip' | 'run_once'
    readonly retryBackoffSeconds: number
    readonly timeoutSeconds: number
    readonly ttlSeconds: number
    readonly rowVersion: number
    readonly createdAt: Date
    readonly updatedAt: Date
}

export type ServiceScheduleRunStatus =
    'queued' | 'running' | 'success' | 'failed' | 'skipped'

export type ServiceScheduleRunTrigger = 'clock' | 'manual' | 'webhook'

export type ServiceScheduleRun = {
    readonly id: string
    readonly scheduleId: string
    readonly status: ServiceScheduleRunStatus
    readonly trigger: ServiceScheduleRunTrigger
    /** The account that asked for a manual run; null for a clock/webhook run. */
    readonly actor: string | null
    /** The occurrence this run consumed; null for a manual/peer run. */
    readonly scheduledFor: Date | null
    readonly attempt: number
    readonly startedAt: Date | null
    readonly finishedAt: Date | null
    readonly exitCode: number | null
    readonly containerId: string | null
    readonly error: string | null
    /** Per-step outcomes in execution order; null for single-command runs. */
    readonly stepResults: ScheduleStepResult[] | null
    /** The last 2000 characters of captured output; null when nothing was captured. */
    readonly logExcerpt: string | null
    /** True when the ledger holds at least one output line. */
    readonly hasLogs: boolean
    readonly createdAt: Date
}

export type ServiceScheduleRunAttemptStatus =
    'running' | 'success' | 'failed' | 'timeout' | 'skipped'

export type ServiceScheduleRunAttempt = {
    readonly id: string
    readonly runId: string
    readonly stepName: string
    readonly attempt: number
    readonly status: ServiceScheduleRunAttemptStatus
    readonly exitCode: number | null
    readonly containerId: string | null
    readonly error: string | null
    readonly startedAt: Date | null
    readonly finishedAt: Date | null
    readonly createdAt: Date
}

export type ServiceScheduleRunLogStream = 'stdout' | 'stderr' | 'system'

export type ServiceScheduleRunLog = {
    readonly sequence: number
    readonly stepName: string
    readonly attempt: number
    readonly stream: ServiceScheduleRunLogStream
    readonly chunk: string
    readonly truncated: boolean
    readonly createdAt: Date
}

/** One schedule plus what the pure tick needs to know about its history. */
export type ScheduleTickInput = {
    readonly schedule: ServiceSchedule
    readonly lastRunAt: Date | null
    readonly running: readonly {
        readonly id: string
        readonly startedAt: Date | null
        readonly createdAt: Date
    }[]
}

export type ServiceScheduleRepositoryRequirements = DatabasePort

const toSchedule = (row: ScheduleRow): ServiceSchedule => ({
    id: row.id,
    serviceId: row.serviceId,
    name: row.name,
    enabled: row.enabled,
    kind: row.scheduleKind,
    expression: row.expression,
    timezone: row.timezone,
    overlap: row.overlap,
    command: row.command,
    steps: row.steps ?? null,
    retries: row.retries,
    pausedAt: row.pausedAt,
    pausedBy: row.pausedBy,
    missedRunPolicy: row.missedRunPolicy,
    retryBackoffSeconds: row.retryBackoffSeconds,
    timeoutSeconds: row.timeoutSeconds,
    ttlSeconds: row.ttlSeconds,
    rowVersion: row.rowVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const toRun = (row: RunRow, hasLogs = false): ServiceScheduleRun => ({
    id: row.id,
    scheduleId: row.scheduleId,
    status: row.status,
    trigger: row.trigger,
    actor: row.actor,
    scheduledFor: row.scheduledFor,
    attempt: row.attempt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    exitCode: row.exitCode,
    containerId: row.containerId,
    error: row.error,
    stepResults: row.stepResults ?? null,
    logExcerpt: row.logExcerpt,
    hasLogs,
    createdAt: row.createdAt,
})

const toAttempt = (row: ScheduleRunAttemptRow): ServiceScheduleRunAttempt => ({
    id: row.id,
    runId: row.runId,
    stepName: row.stepName,
    attempt: row.attempt,
    status: row.status,
    exitCode: row.exitCode,
    containerId: row.containerId,
    error: row.error,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    createdAt: row.createdAt,
})

const toLog = (row: ScheduleRunLogRow): ServiceScheduleRunLog => ({
    sequence: row.sequence,
    stepName: row.stepName,
    attempt: row.attempt,
    stream: row.stream,
    chunk: row.chunk,
    truncated: row.truncated,
    createdAt: row.createdAt,
})

/** One append never grows past this; the caller owns the run-wide budget. */
const MAX_APPEND_ENTRIES = 500
const MAX_LOG_CHUNK_CHARS = 8192

/**
 * One durable event per run transition, written in the SAME transaction as the run row.
 *
 * The clock already rings a local doorbell, but a peer (and every outbox consumer — webhooks,
 * audit) learns about a schedule run from the existing event bus, not from a second dispatch
 * path. A skipped occurrence is a real outcome and is published too, so the history and the bus
 * agree.
 */
const scheduleRunEvent = (input: {
    readonly type: 'schedule.run.created' | 'schedule.run.finished'
    readonly scheduleId: string
    readonly runId: string
    readonly status: ServiceScheduleRunStatus
    readonly trigger: ServiceScheduleRunTrigger
    readonly exitCode: number | null
}): typeof localEventOutbox.$inferInsert => {
    const now = new Date()
    return {
        id: randomUUID(),
        nodeId: resolveNodeId(),
        topic: 'schedule.run',
        payload: {
            eventId: randomUUID(),
            aggregateType: 'schedule',
            aggregateId: input.scheduleId,
            eventType: input.type,
            version: '1',
            occurredAt: now.toISOString(),
            payload: {
                scheduleId: input.scheduleId,
                runId: input.runId,
                status: input.status,
                trigger: input.trigger,
                exitCode: input.exitCode,
            },
            metadata: { source: 'runtime.schedules' },
        },
        state: 'pending',
        retryCount: 0,
        nextRetryAt: now,
        createdAt: now,
        updatedAt: now,
    }
}

export type ServiceScheduleRepositoryShape = {
    readonly list: (
        serviceId: string
    ) => Effect.Effect<
        ServiceSchedule[],
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    readonly find: (
        id: string
    ) => Effect.Effect<
        ServiceSchedule | null,
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    readonly findByName: (
        serviceId: string,
        name: string
    ) => Effect.Effect<
        ServiceSchedule | null,
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    /** The project that owns the service; null when the service does not exist. */
    readonly findServiceProject: (
        serviceId: string
    ) => Effect.Effect<
        string | null,
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    readonly create: (
        input: Pick<
            ServiceSchedule,
            | 'serviceId'
            | 'name'
            | 'enabled'
            | 'kind'
            | 'expression'
            | 'timezone'
            | 'overlap'
            | 'command'
            | 'steps'
            | 'retries'
            | 'missedRunPolicy'
            | 'retryBackoffSeconds'
            | 'timeoutSeconds'
            | 'ttlSeconds'
        >
    ) => Effect.Effect<
        ServiceSchedule,
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    /** Null when the row is gone or its `rowVersion` is not the expected one. */
    readonly update: (
        id: string,
        expectedRowVersion: number,
        patch: Partial<
            Pick<
                ServiceSchedule,
                | 'name'
                | 'enabled'
                | 'kind'
                | 'expression'
                | 'timezone'
                | 'overlap'
                | 'command'
                | 'steps'
                | 'retries'
                | 'missedRunPolicy'
                | 'retryBackoffSeconds'
                | 'timeoutSeconds'
                | 'ttlSeconds'
            >
        >
    ) => Effect.Effect<
        ServiceSchedule | null,
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    readonly remove: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure, ServiceScheduleRepositoryRequirements>
    /**
     * Hold the schedule's clock. `pausedBy` records the actor and, when given, the reason;
     * nothing else about the configuration changes, so resuming restores it as it was.
     */
    readonly pause: (
        id: string,
        input: {
            readonly actor: string
            readonly reason: string | null
            readonly now: Date
        }
    ) => Effect.Effect<
        ServiceSchedule | null,
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    /** Release the clock. A resume of a running schedule is a no-op write in the service. */
    readonly resume: (
        id: string,
        now: Date
    ) => Effect.Effect<
        ServiceSchedule | null,
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    /** Every schedule (enabled and disabled — the tick reports a disabled one as skipped). */
    readonly listTickInputs: () => Effect.Effect<
        ScheduleTickInput[],
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    /**
     * The service's most recent successful deployment: the image and environment a job
     * runs with. Null when the service has never deployed successfully.
     */
    readonly findLatestWorkload: (serviceId: string) => Effect.Effect<
        {
            readonly deploymentId: string
            readonly containerName: string | null
            readonly containerImage: string | null
            readonly environment: string | null
        } | null,
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    /**
     * Null when the occurrence was already claimed: `(scheduleId, scheduledFor)` is unique
     * among non-null slots, and a conflict is an already-fired occurrence, not an error.
     */
    readonly createRun: (input: {
        readonly scheduleId: string
        readonly trigger: ServiceScheduleRunTrigger
        readonly status: ServiceScheduleRunStatus
        readonly actor: string | null
        readonly scheduledFor: Date | null
        readonly attempt: number
        /** Why the occurrence was skipped; null for a run that starts work. */
        readonly error?: string | null
    }) => Effect.Effect<
        ServiceScheduleRun | null,
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    readonly listRuns: (
        scheduleId: string,
        limit: number
    ) => Effect.Effect<
        ServiceScheduleRun[],
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    readonly listRunning: (
        scheduleId: string
    ) => Effect.Effect<
        ServiceScheduleRun[],
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    /** One run of one schedule; null when the id belongs to another schedule. */
    readonly findRun: (
        scheduleId: string,
        runId: string
    ) => Effect.Effect<
        ServiceScheduleRun | null,
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    readonly listRunAttempts: (
        runId: string
    ) => Effect.Effect<
        ServiceScheduleRunAttempt[],
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    /**
     * Append output in bounded chunks. Sequence numbers are per run and assigned here;
     * one call never writes more than 500 rows or keeps a chunk above 8 KiB.
     */
    readonly appendRunLogs: (
        runId: string,
        entries: readonly {
            readonly stepName: string
            readonly attempt: number
            readonly stream: ServiceScheduleRunLogStream
            readonly chunk: string
            readonly truncated?: boolean
        }[]
    ) => Effect.Effect<number, StorageFailure, ServiceScheduleRepositoryRequirements>
    readonly listRunLogs: (
        runId: string,
        input: { readonly afterSequence: number; readonly limit: number }
    ) => Effect.Effect<
        {
            readonly data: ServiceScheduleRunLog[]
            readonly truncated: boolean
        },
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    readonly startAttempt: (input: {
        readonly runId: string
        readonly stepName: string
        readonly attempt: number
        readonly startedAt: Date
    }) => Effect.Effect<
        ServiceScheduleRunAttempt,
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    readonly finishAttempt: (
        id: string,
        patch: {
            readonly status: Exclude<ServiceScheduleRunAttemptStatus, 'running'>
            readonly exitCode?: number | null
            readonly containerId?: string | null
            readonly error?: string | null
            readonly finishedAt: Date
        }
    ) => Effect.Effect<
        ServiceScheduleRunAttempt | null,
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
    readonly finishRun: (
        id: string,
        patch: {
            readonly status: ServiceScheduleRunStatus
            readonly startedAt?: Date | null
            readonly finishedAt?: Date | null
            readonly exitCode?: number | null
            readonly containerId?: string | null
            readonly error?: string | null
            readonly stepResults?: ScheduleStepResult[] | null
            readonly logExcerpt?: string | null
        }
    ) => Effect.Effect<
        ServiceScheduleRun | null,
        StorageFailure,
        ServiceScheduleRepositoryRequirements
    >
}

export class ServiceScheduleRepositoryImpl implements ServiceScheduleRepositoryShape {
    constructor(private readonly peer?: PeerReads) {}

    private use<A, E>(
        run: (db: GlobalDatabase) => Effect.Effect<A, E>
    ): Effect.Effect<A, StorageFailure, ServiceScheduleRepositoryRequirements> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* storage(database, run)
        })
    }

    list(
        serviceId: string
    ): ReturnType<ServiceScheduleRepositoryShape['list']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(serviceSchedules)
                    .where(eq(serviceSchedules.serviceId, serviceId))
                    .orderBy(serviceSchedules.name)
                return rows.map(toSchedule)
            })
        )
    }

    find(id: string): ReturnType<ServiceScheduleRepositoryShape['find']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(serviceSchedules)
                    .where(eq(serviceSchedules.id, id))
                    .limit(1)
                return row === undefined ? null : toSchedule(row)
            })
        )
    }

    findByName(
        serviceId: string,
        name: string
    ): ReturnType<ServiceScheduleRepositoryShape['findByName']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(serviceSchedules)
                    .where(
                        and(
                            eq(serviceSchedules.serviceId, serviceId),
                            eq(serviceSchedules.name, name)
                        )
                    )
                    .limit(1)
                return row === undefined ? null : toSchedule(row)
            })
        )
    }

    findServiceProject(
        serviceId: string
    ): ReturnType<ServiceScheduleRepositoryShape['findServiceProject']> {
        const peerReads = this.peer
        return Effect.gen(function* () {
            const peer = yield* requirePeerReads(peerReads)
            const { services } = yield* peer.call(
                'project',
                projectInternalReadsContract,
                (client) => client.serviceRefs({ ids: [serviceId] })
            )
            return services[0]?.projectId ?? null
        })
    }

    create(
        input: Parameters<ServiceScheduleRepositoryShape['create']>[0]
    ): ReturnType<ServiceScheduleRepositoryShape['create']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .insert(serviceSchedules)
                    .values({
                        serviceId: input.serviceId,
                        name: input.name,
                        enabled: input.enabled,
                        scheduleKind: input.kind,
                        expression: input.expression,
                        timezone: input.timezone,
                        overlap: input.overlap,
                        command: input.command,
                        steps: input.steps,
                        retries: input.retries,
                        missedRunPolicy: input.missedRunPolicy,
                        retryBackoffSeconds: input.retryBackoffSeconds,
                        timeoutSeconds: input.timeoutSeconds,
                        ttlSeconds: input.ttlSeconds,
                    })
                    .returning()
                if (row === undefined) {
                    return yield* new StorageFailure({
                        cause: new Error('service schedule wrote no row'),
                    })
                }
                return toSchedule(row)
            })
        )
    }

    update(
        id: string,
        expectedRowVersion: number,
        patch: Parameters<ServiceScheduleRepositoryShape['update']>[2]
    ): ReturnType<ServiceScheduleRepositoryShape['update']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .update(serviceSchedules)
                    .set({
                        ...(patch.name === undefined
                            ? {}
                            : { name: patch.name }),
                        ...(patch.enabled === undefined
                            ? {}
                            : { enabled: patch.enabled }),
                        ...(patch.kind === undefined
                            ? {}
                            : { scheduleKind: patch.kind }),
                        ...(patch.expression === undefined
                            ? {}
                            : { expression: patch.expression }),
                        ...(patch.timezone === undefined
                            ? {}
                            : { timezone: patch.timezone }),
                        ...(patch.overlap === undefined
                            ? {}
                            : { overlap: patch.overlap }),
                        ...(patch.command === undefined
                            ? {}
                            : { command: patch.command, steps: null }),
                        ...(patch.steps === undefined
                            ? {}
                            : { steps: patch.steps, command: null }),
                        ...(patch.retries === undefined
                            ? {}
                            : { retries: patch.retries }),
                        ...(patch.missedRunPolicy === undefined
                            ? {}
                            : { missedRunPolicy: patch.missedRunPolicy }),
                        ...(patch.retryBackoffSeconds === undefined
                            ? {}
                            : {
                                  retryBackoffSeconds:
                                      patch.retryBackoffSeconds,
                              }),
                        ...(patch.timeoutSeconds === undefined
                            ? {}
                            : { timeoutSeconds: patch.timeoutSeconds }),
                        ...(patch.ttlSeconds === undefined
                            ? {}
                            : { ttlSeconds: patch.ttlSeconds }),
                        rowVersion: expectedRowVersion + 1,
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(serviceSchedules.id, id),
                            eq(serviceSchedules.rowVersion, expectedRowVersion)
                        )
                    )
                    .returning()
                return row === undefined ? null : toSchedule(row)
            })
        )
    }

    remove(id: string): ReturnType<ServiceScheduleRepositoryShape['remove']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .delete(serviceSchedules)
                    .where(eq(serviceSchedules.id, id))
                    .returning({ id: serviceSchedules.id })
                return rows.length > 0
            })
        )
    }

    pause(
        id: string,
        input: Parameters<ServiceScheduleRepositoryShape['pause']>[1]
    ): ReturnType<ServiceScheduleRepositoryShape['pause']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const reason = input.reason?.trim() ?? ''
                const pausedBy =
                    reason.length === 0
                        ? input.actor
                        : `${input.actor}: ${reason.slice(0, 200)}`
                const [row] = yield* db
                    .update(serviceSchedules)
                    .set({
                        pausedAt: input.now,
                        pausedBy,
                        rowVersion: sql`${serviceSchedules.rowVersion} + 1`,
                        updatedAt: input.now,
                    })
                    .where(eq(serviceSchedules.id, id))
                    .returning()
                return row === undefined ? null : toSchedule(row)
            })
        )
    }

    resume(
        id: string,
        now: Date
    ): ReturnType<ServiceScheduleRepositoryShape['resume']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .update(serviceSchedules)
                    .set({
                        pausedAt: null,
                        pausedBy: null,
                        rowVersion: sql`${serviceSchedules.rowVersion} + 1`,
                        updatedAt: now,
                    })
                    .where(eq(serviceSchedules.id, id))
                    .returning()
                return row === undefined ? null : toSchedule(row)
            })
        )
    }

    listTickInputs(): ReturnType<
        ServiceScheduleRepositoryShape['listTickInputs']
    > {
        return this.use((db) =>
            Effect.gen(function* () {
                const [schedules, lastStarts, running] = yield* Effect.all(
                    [
                        // A paused schedule is not part of the due scan: it never fires and must
                        // not produce a skipped row for every occurrence it sits out.
                        db
                            .select()
                            .from(serviceSchedules)
                            .where(isNull(serviceSchedules.pausedAt)),
                        db
                            .select({
                                scheduleId: serviceScheduleRuns.scheduleId,
                                // Every run row moves the anchor, including a skipped one: a missed
                                // occurrence is consumed, not re-evaluated every tick forever.
                                lastRunAt: max(serviceScheduleRuns.createdAt),
                            })
                            .from(serviceScheduleRuns)
                            .groupBy(serviceScheduleRuns.scheduleId),
                        db
                            .select({
                                id: serviceScheduleRuns.id,
                                scheduleId: serviceScheduleRuns.scheduleId,
                                startedAt: serviceScheduleRuns.startedAt,
                                createdAt: serviceScheduleRuns.createdAt,
                            })
                            .from(serviceScheduleRuns)
                            .where(
                                inArray(serviceScheduleRuns.status, [
                                    'queued',
                                    'running',
                                ])
                            ),
                    ],
                    // Sequential: the three reads share this database context.
                    { concurrency: 1 }
                )

                const lastBySchedule = new Map(
                    lastStarts.map((row) => [row.scheduleId, row.lastRunAt])
                )
                const runningBySchedule = new Map<
                    string,
                    {
                        id: string
                        startedAt: Date | null
                        createdAt: Date
                    }[]
                >()
                for (const row of running) {
                    const list = runningBySchedule.get(row.scheduleId) ?? []
                    list.push({
                        id: row.id,
                        startedAt: row.startedAt,
                        createdAt: row.createdAt,
                    })
                    runningBySchedule.set(row.scheduleId, list)
                }

                return schedules.map((row) => {
                    const last = lastBySchedule.get(row.id)
                    return {
                        schedule: toSchedule(row),
                        lastRunAt: last ?? null,
                        running: runningBySchedule.get(row.id) ?? [],
                    }
                })
            })
        )
    }

    findLatestWorkload(
        serviceId: string
    ): ReturnType<ServiceScheduleRepositoryShape['findLatestWorkload']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select({
                        id: deployments.id,
                        containerName: deployments.containerName,
                        containerImage: deployments.containerImage,
                        environment: deployments.environment,
                    })
                    .from(deployments)
                    .where(
                        and(
                            eq(deployments.serviceId, serviceId),
                            eq(deployments.status, 'success'),
                            isNotNull(deployments.containerImage)
                        )
                    )
                    .orderBy(
                        desc(deployments.deployCompletedAt),
                        desc(deployments.createdAt)
                    )
                    .limit(1)
                return row === undefined
                    ? null
                    : {
                          deploymentId: row.id,
                          containerName: row.containerName,
                          containerImage: row.containerImage,
                          environment: row.environment,
                      }
            })
        )
    }

    createRun(
        input: Parameters<ServiceScheduleRepositoryShape['createRun']>[0]
    ): ReturnType<ServiceScheduleRepositoryShape['createRun']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    const [row] = yield* tx
                        .insert(serviceScheduleRuns)
                        .values({
                            scheduleId: input.scheduleId,
                            trigger: input.trigger,
                            status: input.status,
                            actor: input.actor,
                            scheduledFor: input.scheduledFor,
                            attempt: input.attempt,
                            error: input.error ?? null,
                        })
                        // A slot fires once even when two replicas wake for it: the partial
                        // unique index turns the second insert into a no-op, and the caller
                        // treats `null` as "already fired".
                        .onConflictDoNothing()
                        .returning()
                    if (row === undefined) return null
                    // The run row and its event commit together: a crash cannot record a run
                    // that no consumer ever sees, or publish a run that does not exist.
                    yield* tx.insert(localEventOutbox).values(
                        scheduleRunEvent({
                            type: 'schedule.run.created',
                            scheduleId: row.scheduleId,
                            runId: row.id,
                            status: row.status,
                            trigger: row.trigger,
                            exitCode: row.exitCode,
                        })
                    )
                    return toRun(row)
                })
            )
        })
    }

    listRuns(
        scheduleId: string,
        limit: number
    ): ReturnType<ServiceScheduleRepositoryShape['listRuns']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(serviceScheduleRuns)
                    .where(eq(serviceScheduleRuns.scheduleId, scheduleId))
                    .orderBy(desc(serviceScheduleRuns.createdAt))
                    .limit(limit)
                if (rows.length === 0) return []
                const logged = yield* db
                    .selectDistinct({ runId: scheduleRunLogs.runId })
                    .from(scheduleRunLogs)
                    .where(
                        inArray(
                            scheduleRunLogs.runId,
                            rows.map((row) => row.id)
                        )
                    )
                const withLogs = new Set(logged.map((row) => row.runId))
                return rows.map((row) => toRun(row, withLogs.has(row.id)))
            })
        )
    }

    findRun(
        scheduleId: string,
        runId: string
    ): ReturnType<ServiceScheduleRepositoryShape['findRun']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .select()
                    .from(serviceScheduleRuns)
                    .where(
                        and(
                            eq(serviceScheduleRuns.id, runId),
                            eq(serviceScheduleRuns.scheduleId, scheduleId)
                        )
                    )
                    .limit(1)
                if (row === undefined) return null
                const [logged] = yield* db
                    .select({ id: scheduleRunLogs.id })
                    .from(scheduleRunLogs)
                    .where(eq(scheduleRunLogs.runId, row.id))
                    .limit(1)
                return toRun(row, logged !== undefined)
            })
        )
    }

    listRunAttempts(
        runId: string
    ): ReturnType<ServiceScheduleRepositoryShape['listRunAttempts']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(scheduleRunAttempts)
                    .where(eq(scheduleRunAttempts.runId, runId))
                    .orderBy(
                        asc(scheduleRunAttempts.createdAt),
                        asc(scheduleRunAttempts.attempt)
                    )
                return rows.map(toAttempt)
            })
        )
    }

    appendRunLogs(
        runId: string,
        entries: Parameters<ServiceScheduleRepositoryShape['appendRunLogs']>[1]
    ): ReturnType<ServiceScheduleRepositoryShape['appendRunLogs']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    const bounded = entries
                        .slice(0, MAX_APPEND_ENTRIES)
                        .map((entry) => ({
                            ...entry,
                            truncated:
                                entry.truncated === true ||
                                entry.chunk.length > MAX_LOG_CHUNK_CHARS,
                            chunk:
                                entry.chunk.length > MAX_LOG_CHUNK_CHARS
                                    ? entry.chunk.slice(0, MAX_LOG_CHUNK_CHARS)
                                    : entry.chunk,
                        }))
                    if (bounded.length === 0) return 0
                    const [highest] = yield* tx
                        .select({ sequence: max(scheduleRunLogs.sequence) })
                        .from(scheduleRunLogs)
                        .where(eq(scheduleRunLogs.runId, runId))
                    const base = highest?.sequence ?? 0
                    yield* tx.insert(scheduleRunLogs).values(
                        bounded.map((entry, index) => ({
                            runId,
                            stepName: entry.stepName,
                            attempt: entry.attempt,
                            sequence: base + index + 1,
                            stream: entry.stream,
                            chunk: entry.chunk,
                            truncated: entry.truncated,
                        }))
                    )
                    return bounded.length
                })
            )
        })
    }

    listRunLogs(
        runId: string,
        input: Parameters<ServiceScheduleRepositoryShape['listRunLogs']>[1]
    ): ReturnType<ServiceScheduleRepositoryShape['listRunLogs']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(scheduleRunLogs)
                    .where(
                        and(
                            eq(scheduleRunLogs.runId, runId),
                            gt(scheduleRunLogs.sequence, input.afterSequence)
                        )
                    )
                    .orderBy(asc(scheduleRunLogs.sequence))
                    .limit(input.limit + 1)
                return {
                    data: rows.slice(0, input.limit).map(toLog),
                    truncated: rows.length > input.limit,
                }
            })
        )
    }

    startAttempt(
        input: Parameters<ServiceScheduleRepositoryShape['startAttempt']>[0]
    ): ReturnType<ServiceScheduleRepositoryShape['startAttempt']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .insert(scheduleRunAttempts)
                    .values({
                        runId: input.runId,
                        stepName: input.stepName,
                        attempt: input.attempt,
                        status: 'running',
                        startedAt: input.startedAt,
                    })
                    .returning()
                if (row === undefined) {
                    return yield* new StorageFailure({
                        cause: new Error(
                            'service schedule attempt wrote no row'
                        ),
                    })
                }
                return toAttempt(row)
            })
        )
    }

    finishAttempt(
        id: string,
        patch: Parameters<ServiceScheduleRepositoryShape['finishAttempt']>[1]
    ): ReturnType<ServiceScheduleRepositoryShape['finishAttempt']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const [row] = yield* db
                    .update(scheduleRunAttempts)
                    .set({
                        status: patch.status,
                        ...(patch.exitCode === undefined
                            ? {}
                            : { exitCode: patch.exitCode }),
                        ...(patch.containerId === undefined
                            ? {}
                            : { containerId: patch.containerId }),
                        ...(patch.error === undefined
                            ? {}
                            : { error: patch.error }),
                        finishedAt: patch.finishedAt,
                    })
                    .where(
                        and(
                            eq(scheduleRunAttempts.id, id),
                            eq(scheduleRunAttempts.status, 'running')
                        )
                    )
                    .returning()
                return row === undefined ? null : toAttempt(row)
            })
        )
    }

    listRunning(
        scheduleId: string
    ): ReturnType<ServiceScheduleRepositoryShape['listRunning']> {
        return this.use((db) =>
            Effect.gen(function* () {
                const rows = yield* db
                    .select()
                    .from(serviceScheduleRuns)
                    .where(
                        and(
                            eq(serviceScheduleRuns.scheduleId, scheduleId),
                            inArray(serviceScheduleRuns.status, [
                                'queued',
                                'running',
                            ])
                        )
                    )
                    .orderBy(desc(serviceScheduleRuns.createdAt))
                return rows.map((row) => toRun(row))
            })
        )
    }

    finishRun(
        id: string,
        patch: Parameters<ServiceScheduleRepositoryShape['finishRun']>[1]
    ): ReturnType<ServiceScheduleRepositoryShape['finishRun']> {
        return Effect.gen(function* () {
            const database = yield* DatabasePort
            return yield* databaseTransaction(database, (tx) =>
                Effect.gen(function* () {
                    const [row] = yield* tx
                        .update(serviceScheduleRuns)
                        .set({
                            status: patch.status,
                            ...(patch.startedAt === undefined
                                ? {}
                                : { startedAt: patch.startedAt }),
                            ...(patch.finishedAt === undefined
                                ? {}
                                : { finishedAt: patch.finishedAt }),
                            ...(patch.exitCode === undefined
                                ? {}
                                : { exitCode: patch.exitCode }),
                            ...(patch.containerId === undefined
                                ? {}
                                : { containerId: patch.containerId }),
                            ...(patch.error === undefined
                                ? {}
                                : { error: patch.error }),
                            ...(patch.stepResults === undefined
                                ? {}
                                : { stepResults: patch.stepResults }),
                            ...(patch.logExcerpt === undefined
                                ? {}
                                : { logExcerpt: patch.logExcerpt }),
                        })
                        // The first terminal write wins. A retried result/TTL settle cannot
                        // overwrite a finished run or publish a second `finished` event.
                        .where(
                            and(
                                eq(serviceScheduleRuns.id, id),
                                notInArray(serviceScheduleRuns.status, [
                                    'success',
                                    'failed',
                                    'skipped',
                                ])
                            )
                        )
                        .returning()
                    if (
                        row !== undefined &&
                        (row.status === 'success' ||
                            row.status === 'failed' ||
                            row.status === 'skipped')
                    ) {
                        yield* tx.insert(localEventOutbox).values(
                            scheduleRunEvent({
                                type: 'schedule.run.finished',
                                scheduleId: row.scheduleId,
                                runId: row.id,
                                status: row.status,
                                trigger: row.trigger,
                                exitCode: row.exitCode,
                            })
                        )
                    }
                    return row === undefined ? null : toRun(row)
                })
            )
        })
    }
}

export class ServiceScheduleRepository extends Context.Service<
    ServiceScheduleRepository,
    ServiceScheduleRepositoryShape
>()('runtime/ServiceScheduleRepository') {
    static readonly live = ServiceScheduleRepositoryImpl
}
