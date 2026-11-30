import { and, desc, eq, inArray, isNotNull, max } from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import { services } from '@deployer/nest-schema/global/project/deployment'
import { deployments } from '@deployer/nest-schema/global/runtime/deployment'
import {
    serviceScheduleRuns,
    serviceSchedules,
    type ScheduleStepDefinition,
    type ScheduleStepResult,
} from '@deployer/nest-schema/global/runtime/schedule'
import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../core/database/runtime-db'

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
    readonly startedAt: Date | null
    readonly finishedAt: Date | null
    readonly exitCode: number | null
    readonly containerId: string | null
    readonly error: string | null
    /** Per-step outcomes in execution order; null for single-command runs. */
    readonly stepResults: ScheduleStepResult[] | null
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

export type ServiceScheduleRepositoryRequirements =
    RuntimeDb | RuntimeDatabasePort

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
    timeoutSeconds: row.timeoutSeconds,
    ttlSeconds: row.ttlSeconds,
    rowVersion: row.rowVersion,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
})

const toRun = (row: RunRow): ServiceScheduleRun => ({
    id: row.id,
    scheduleId: row.scheduleId,
    status: row.status,
    trigger: row.trigger,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    exitCode: row.exitCode,
    containerId: row.containerId,
    error: row.error,
    stepResults: row.stepResults ?? null,
    createdAt: row.createdAt,
})

export type ServiceScheduleRepositoryShape = {
    readonly list: (
        serviceId: string
    ) => Effect.Effect<
        ServiceSchedule[],
        DbError,
        ServiceScheduleRepositoryRequirements
    >
    readonly find: (
        id: string
    ) => Effect.Effect<
        ServiceSchedule | null,
        DbError,
        ServiceScheduleRepositoryRequirements
    >
    readonly findByName: (
        serviceId: string,
        name: string
    ) => Effect.Effect<
        ServiceSchedule | null,
        DbError,
        ServiceScheduleRepositoryRequirements
    >
    /** The project that owns the service; null when the service does not exist. */
    readonly findServiceProject: (
        serviceId: string
    ) => Effect.Effect<
        string | null,
        DbError,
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
            | 'timeoutSeconds'
            | 'ttlSeconds'
        >
    ) => Effect.Effect<
        ServiceSchedule,
        DbError,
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
                | 'timeoutSeconds'
                | 'ttlSeconds'
            >
        >
    ) => Effect.Effect<
        ServiceSchedule | null,
        DbError,
        ServiceScheduleRepositoryRequirements
    >
    readonly remove: (
        id: string
    ) => Effect.Effect<boolean, DbError, ServiceScheduleRepositoryRequirements>
    /** Every schedule (enabled and disabled — the tick reports a disabled one as skipped). */
    readonly listTickInputs: () => Effect.Effect<
        ScheduleTickInput[],
        DbError,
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
        DbError,
        ServiceScheduleRepositoryRequirements
    >
    readonly createRun: (input: {
        readonly scheduleId: string
        readonly trigger: ServiceScheduleRunTrigger
        readonly status: ServiceScheduleRunStatus
    }) => Effect.Effect<
        ServiceScheduleRun,
        DbError,
        ServiceScheduleRepositoryRequirements
    >
    readonly listRuns: (
        scheduleId: string,
        limit: number
    ) => Effect.Effect<
        ServiceScheduleRun[],
        DbError,
        ServiceScheduleRepositoryRequirements
    >
    readonly listRunning: (
        scheduleId: string
    ) => Effect.Effect<
        ServiceScheduleRun[],
        DbError,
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
        }
    ) => Effect.Effect<
        ServiceScheduleRun | null,
        DbError,
        ServiceScheduleRepositoryRequirements
    >
}

export class ServiceScheduleRepositoryImpl implements ServiceScheduleRepositoryShape {
    private use<A>(
        run: (db: GlobalDatabase) => Promise<A>
    ): Effect.Effect<A, DbError, ServiceScheduleRepositoryRequirements> {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            return yield* database.use(run)
        })
    }

    list(
        serviceId: string
    ): ReturnType<ServiceScheduleRepositoryShape['list']> {
        return this.use(async (db) => {
            const rows = await db
                .select()
                .from(serviceSchedules)
                .where(eq(serviceSchedules.serviceId, serviceId))
                .orderBy(serviceSchedules.name)
            return rows.map(toSchedule)
        })
    }

    find(id: string): ReturnType<ServiceScheduleRepositoryShape['find']> {
        return this.use(async (db) => {
            const [row] = await db
                .select()
                .from(serviceSchedules)
                .where(eq(serviceSchedules.id, id))
                .limit(1)
            return row === undefined ? null : toSchedule(row)
        })
    }

    findByName(
        serviceId: string,
        name: string
    ): ReturnType<ServiceScheduleRepositoryShape['findByName']> {
        return this.use(async (db) => {
            const [row] = await db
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
    }

    findServiceProject(
        serviceId: string
    ): ReturnType<ServiceScheduleRepositoryShape['findServiceProject']> {
        return this.use(async (db) => {
            const [row] = await db
                .select({ projectId: services.projectId })
                .from(services)
                .where(eq(services.id, serviceId))
                .limit(1)
            return row?.projectId ?? null
        })
    }

    create(
        input: Parameters<ServiceScheduleRepositoryShape['create']>[0]
    ): ReturnType<ServiceScheduleRepositoryShape['create']> {
        return this.use(async (db) => {
            const [row] = await db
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
                    timeoutSeconds: input.timeoutSeconds,
                    ttlSeconds: input.ttlSeconds,
                })
                .returning()
            if (row === undefined)
                throw new Error('service schedule wrote no row')
            return toSchedule(row)
        })
    }

    update(
        id: string,
        expectedRowVersion: number,
        patch: Parameters<ServiceScheduleRepositoryShape['update']>[2]
    ): ReturnType<ServiceScheduleRepositoryShape['update']> {
        return this.use(async (db) => {
            const [row] = await db
                .update(serviceSchedules)
                .set({
                    ...(patch.name === undefined ? {} : { name: patch.name }),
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
    }

    remove(id: string): ReturnType<ServiceScheduleRepositoryShape['remove']> {
        return this.use(async (db) => {
            const rows = await db
                .delete(serviceSchedules)
                .where(eq(serviceSchedules.id, id))
                .returning({ id: serviceSchedules.id })
            return rows.length > 0
        })
    }

    listTickInputs(): ReturnType<
        ServiceScheduleRepositoryShape['listTickInputs']
    > {
        return this.use(async (db) => {
            const [schedules, lastStarts, running] = await Promise.all([
                db.select().from(serviceSchedules),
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
            ])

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
                    lastRunAt:
                        last === null || last === undefined ? null : last,
                    running: runningBySchedule.get(row.id) ?? [],
                }
            })
        })
    }

    findLatestWorkload(
        serviceId: string
    ): ReturnType<ServiceScheduleRepositoryShape['findLatestWorkload']> {
        return this.use(async (db) => {
            const [row] = await db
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
    }

    createRun(
        input: Parameters<ServiceScheduleRepositoryShape['createRun']>[0]
    ): ReturnType<ServiceScheduleRepositoryShape['createRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .insert(serviceScheduleRuns)
                .values({
                    scheduleId: input.scheduleId,
                    trigger: input.trigger,
                    status: input.status,
                })
                .returning()
            if (row === undefined)
                throw new Error('service schedule run wrote no row')
            return toRun(row)
        })
    }

    listRuns(
        scheduleId: string,
        limit: number
    ): ReturnType<ServiceScheduleRepositoryShape['listRuns']> {
        return this.use(async (db) => {
            const rows = await db
                .select()
                .from(serviceScheduleRuns)
                .where(eq(serviceScheduleRuns.scheduleId, scheduleId))
                .orderBy(desc(serviceScheduleRuns.createdAt))
                .limit(limit)
            return rows.map(toRun)
        })
    }

    listRunning(
        scheduleId: string
    ): ReturnType<ServiceScheduleRepositoryShape['listRunning']> {
        return this.use(async (db) => {
            const rows = await db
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
            return rows.map(toRun)
        })
    }

    finishRun(
        id: string,
        patch: Parameters<ServiceScheduleRepositoryShape['finishRun']>[1]
    ): ReturnType<ServiceScheduleRepositoryShape['finishRun']> {
        return this.use(async (db) => {
            const [row] = await db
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
                })
                .where(eq(serviceScheduleRuns.id, id))
                .returning()
            return row === undefined ? null : toRun(row)
        })
    }
}

export class ServiceScheduleRepository extends Context.Service<
    ServiceScheduleRepository,
    ServiceScheduleRepositoryShape
>()('runtime/ServiceScheduleRepository') {
    static readonly live = ServiceScheduleRepositoryImpl
}
