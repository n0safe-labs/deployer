import {
    and,
    desc,
    eq,
    inArray,
    isNotNull,
    isNull,
    lte,
    max,
    notInArray,
    sql,
} from 'drizzle-orm'
import { Context, Effect } from 'effect'

import type { DbError } from '@deployer/effect-infra'
import { projects, services } from '@deployer/schema/global/project/deployment'
import { deployments } from '@deployer/schema/global/runtime/deployment'
import {
    runbookActionRuns,
    runbookActions,
    runbookApprovals,
    runbookEvents,
    runbookRuns,
    runbooks,
    type RunbookActionKind,
    type RunbookActionOutcome,
    type RunbookActionRow,
    type RunbookActionRunRow,
    type RunbookApprovalRow,
    type RunbookApprovalStatus,
    type RunbookEventRow,
    type RunbookRunActor,
    type RunbookRow,
    type RunbookRunRow,
    type RunbookRunStatus,
    type RunbookRunSummary,
    type RunbookTriggerConfig,
    type RunbookTriggerKind,
} from '@deployer/schema/global/runtime/runbook'

import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'

export type RunbookRepositoryRequirements = RuntimeDb | RuntimeDatabasePort

export type RunbookActionInput = {
    readonly kind: RunbookActionKind
    readonly config: Record<string, unknown>
    readonly continueOnFailure: boolean
    readonly retries: number
    readonly timeoutSeconds: number | null
}

export type RunbookCreateInput = {
    readonly organizationId: string
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly name: string
    readonly description: string
    readonly enabled: boolean
    readonly triggerKind: RunbookTriggerKind
    readonly triggerConfig: RunbookTriggerConfig
    readonly approvalRequired: boolean
    readonly approverUserIds: readonly string[]
    readonly dryRunDefault: boolean
    readonly retryLimit: number
    readonly timeoutSeconds: number
    readonly createdBy: string | null
}

export type RunbookUpdateInput = {
    readonly name?: string
    readonly description?: string
    readonly enabled?: boolean
    readonly triggerKind?: RunbookTriggerKind
    readonly triggerConfig?: RunbookTriggerConfig
    readonly approvalRequired?: boolean
    readonly approverUserIds?: readonly string[]
    readonly dryRunDefault?: boolean
    readonly retryLimit?: number
    readonly timeoutSeconds?: number
}

export type RunbookRunCreateInput = {
    readonly runbookId: string
    readonly organizationId: string
    readonly status: RunbookRunStatus
    readonly trigger: RunbookTriggerKind
    readonly dryRun: boolean
    readonly actor: RunbookRunActor | null
    readonly summary: RunbookRunSummary
    /** Set for a run that is already settled at creation (approval_unavailable). */
    readonly error?: string | null
    readonly finishedAt?: Date | null
}

export type RunbookActionRunCreateInput = {
    readonly runId: string
    readonly actionId: string | null
    readonly position: number
    readonly kind: string
    readonly status: RunbookActionRunRow['status']
    readonly attempts: number
    readonly outcome: RunbookActionOutcome | null
    readonly error: string | null
    readonly startedAt: Date | null
}

export type RunbookApprovalCreateInput = {
    readonly runbookId: string
    readonly runId: string
    readonly actionRunId?: string | null
    readonly requestedBy: string | null
    readonly approverUserIds: readonly string[]
    readonly expiresAt: Date | null
}

export type RunbookEventInput = {
    readonly runId: string | null
    readonly runbookId: string
    readonly kind: string
    readonly actor: string | null
    readonly detail: Record<string, unknown>
}

export type RunbookDeploymentSummary = {
    readonly id: string
    readonly environment: string
    readonly environmentId: string | null
    readonly containerName: string | null
    readonly metadata: unknown
}

export type RunbookScheduleInputRow = {
    readonly runbook: RunbookRow
    readonly lastRunAt: Date | null
}

export type RunbookRepositoryShape = {
    readonly list: (filter: {
        readonly organizationId: string
        readonly projectId?: string
        readonly serviceId?: string
        readonly triggerKind?: RunbookTriggerKind
        readonly limit: number
    }) => Effect.Effect<RunbookRow[], DbError, RunbookRepositoryRequirements>
    readonly find: (
        id: string,
        organizationId: string
    ) => Effect.Effect<
        RunbookRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    /** Tenant-free read used by the system-actor trigger; the id is the capability. */
    readonly findAny: (
        id: string
    ) => Effect.Effect<
        RunbookRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    /**
     * Enabled books configured for a trigger and dedupe key, for the signed
     * system-dispatch fan-out. Bounded so a wildcard misconfiguration cannot
     * turn one alert into an unbounded sweep.
     */
    readonly listEnabledByTriggerDedupe: (filter: {
        readonly triggerKind: RunbookTriggerKind
        readonly dedupeKey: string
        readonly organizationId?: string
    }) => Effect.Effect<RunbookRow[], DbError, RunbookRepositoryRequirements>
    readonly findServiceScope: (
        serviceId: string
    ) => Effect.Effect<
        { readonly projectId: string; readonly organizationId: string } | null,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly findProjectScope: (
        projectId: string
    ) => Effect.Effect<
        { readonly organizationId: string } | null,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly create: (
        input: RunbookCreateInput,
        actions: readonly RunbookActionInput[]
    ) => Effect.Effect<RunbookRow, DbError, RunbookRepositoryRequirements>
    /** Null when the row is gone or its `rowVersion` is not the expected one. */
    readonly update: (
        id: string,
        expectedRowVersion: number,
        patch: RunbookUpdateInput,
        actions: readonly RunbookActionInput[] | undefined
    ) => Effect.Effect<
        RunbookRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly remove: (
        id: string,
        organizationId: string
    ) => Effect.Effect<boolean, DbError, RunbookRepositoryRequirements>
    readonly listActions: (
        runbookId: string
    ) => Effect.Effect<
        RunbookActionRow[],
        DbError,
        RunbookRepositoryRequirements
    >
    readonly replaceActions: (
        runbookId: string,
        actions: readonly RunbookActionInput[]
    ) => Effect.Effect<
        RunbookActionRow[],
        DbError,
        RunbookRepositoryRequirements
    >
    readonly listRuns: (
        runbookId: string,
        limit: number
    ) => Effect.Effect<RunbookRunRow[], DbError, RunbookRepositoryRequirements>
    readonly listRunningRuns: (
        runbookId: string
    ) => Effect.Effect<RunbookRunRow[], DbError, RunbookRepositoryRequirements>
    readonly findRun: (
        runId: string
    ) => Effect.Effect<
        RunbookRunRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly listActionRuns: (
        runId: string
    ) => Effect.Effect<
        RunbookActionRunRow[],
        DbError,
        RunbookRepositoryRequirements
    >
    readonly listEvents: (
        runbookId: string,
        limit: number
    ) => Effect.Effect<
        RunbookEventRow[],
        DbError,
        RunbookRepositoryRequirements
    >
    readonly listRunEvents: (
        runId: string
    ) => Effect.Effect<
        RunbookEventRow[],
        DbError,
        RunbookRepositoryRequirements
    >
    readonly createRun: (
        input: RunbookRunCreateInput
    ) => Effect.Effect<RunbookRunRow, DbError, RunbookRepositoryRequirements>
    readonly createActionRun: (
        input: RunbookActionRunCreateInput
    ) => Effect.Effect<
        RunbookActionRunRow,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly updateActionRun: (
        id: string,
        patch: {
            readonly status?: RunbookActionRunRow['status']
            readonly attempts?: number
            readonly outcome?: RunbookActionOutcome | null
            readonly error?: string | null
            readonly startedAt?: Date | null
            readonly finishedAt?: Date | null
        }
    ) => Effect.Effect<
        RunbookActionRunRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly startRun: (
        id: string,
        startedAt: Date
    ) => Effect.Effect<
        RunbookRunRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    /** pending_approval → queued, after an approval was granted. */
    readonly queueRun: (
        id: string
    ) => Effect.Effect<
        RunbookRunRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    /** running → pending_approval, when an `approval` action parks the run. */
    readonly parkRunForApproval: (
        id: string
    ) => Effect.Effect<
        RunbookRunRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly attachApproval: (
        id: string,
        approvalId: string
    ) => Effect.Effect<
        RunbookRunRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly finishRun: (
        id: string,
        patch: {
            readonly status: RunbookRunStatus
            readonly finishedAt: Date
            readonly error?: string | null
            readonly summary?: RunbookRunSummary
        }
    ) => Effect.Effect<
        RunbookRunRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly cancelRun: (
        id: string,
        finishedAt: Date
    ) => Effect.Effect<
        RunbookRunRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    /** An active run already carrying this dedupe key, for the alert/incident path. */
    readonly findActiveRunByDedupe: (
        runbookId: string,
        dedupeKey: string
    ) => Effect.Effect<
        RunbookRunRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    /** True when ANY run already consumed this schedule slot. */
    readonly hasRunForSlot: (
        runbookId: string,
        scheduledFor: string
    ) => Effect.Effect<boolean, DbError, RunbookRepositoryRequirements>
    readonly createApproval: (
        input: RunbookApprovalCreateInput
    ) => Effect.Effect<
        RunbookApprovalRow,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly findApprovalForRun: (
        runId: string
    ) => Effect.Effect<
        RunbookApprovalRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly findApprovalForActionRun: (
        actionRunId: string
    ) => Effect.Effect<
        RunbookApprovalRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly findPendingActionApprovalForRun: (
        runId: string
    ) => Effect.Effect<
        RunbookApprovalRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly findLatestApprovalForRun: (
        runId: string
    ) => Effect.Effect<
        RunbookApprovalRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly decideApproval: (
        id: string,
        patch: {
            readonly status: Exclude<RunbookApprovalStatus, 'pending'>
            readonly decidedBy: string | null
            readonly decidedAt: Date
            readonly comment?: string | null
        }
    ) => Effect.Effect<
        RunbookApprovalRow | null,
        DbError,
        RunbookRepositoryRequirements
    >
    /** Pending approvals whose deadline already passed, for the clock's reaper. */
    readonly listExpiredApprovals: (
        now: Date
    ) => Effect.Effect<
        RunbookApprovalRow[],
        DbError,
        RunbookRepositoryRequirements
    >
    readonly appendEvent: (
        input: RunbookEventInput
    ) => Effect.Effect<RunbookEventRow, DbError, RunbookRepositoryRequirements>
    readonly findLatestSuccessfulDeployment: (
        serviceId: string
    ) => Effect.Effect<
        RunbookDeploymentSummary | null,
        DbError,
        RunbookRepositoryRequirements
    >
    readonly listRecentSuccessfulDeployments: (
        serviceId: string,
        limit: number
    ) => Effect.Effect<
        RunbookDeploymentSummary[],
        DbError,
        RunbookRepositoryRequirements
    >
    readonly listScheduleInputs: () => Effect.Effect<
        RunbookScheduleInputRow[],
        DbError,
        RunbookRepositoryRequirements
    >
}

const toDeploymentSummary = (row: {
    id: string
    environment: string
    environmentId: string | null
    containerName: string | null
    metadata: unknown
}): RunbookDeploymentSummary => ({
    id: row.id,
    environment: row.environment,
    environmentId: row.environmentId,
    containerName: row.containerName,
    metadata: row.metadata,
})

export class RunbookRepositoryImpl implements RunbookRepositoryShape {
    private use<A>(
        run: (db: GlobalDatabase) => Promise<A>
    ): Effect.Effect<A, DbError, RunbookRepositoryRequirements> {
        return Effect.gen(function* () {
            const database = yield* RuntimeDb
            return yield* database.use(run)
        })
    }

    private actionsOf(
        runbookId: string,
        actions: readonly RunbookActionInput[]
    ): (typeof runbookActions.$inferInsert)[] {
        return actions.map((action, index) => ({
            runbookId,
            position: index,
            kind: action.kind,
            config: action.config,
            continueOnFailure: action.continueOnFailure,
            retries: action.retries,
            timeoutSeconds: action.timeoutSeconds,
        }))
    }

    list(
        filter: Parameters<RunbookRepositoryShape['list']>[0]
    ): ReturnType<RunbookRepositoryShape['list']> {
        return this.use(async (db) => {
            const conditions = [
                eq(runbooks.organizationId, filter.organizationId),
                ...(filter.projectId === undefined
                    ? []
                    : [eq(runbooks.projectId, filter.projectId)]),
                ...(filter.serviceId === undefined
                    ? []
                    : [eq(runbooks.serviceId, filter.serviceId)]),
                ...(filter.triggerKind === undefined
                    ? []
                    : [eq(runbooks.triggerKind, filter.triggerKind)]),
            ]
            return db
                .select()
                .from(runbooks)
                .where(and(...conditions))
                .orderBy(desc(runbooks.createdAt))
                .limit(filter.limit)
        })
    }

    find(
        id: string,
        organizationId: string
    ): ReturnType<RunbookRepositoryShape['find']> {
        return this.use(async (db) => {
            const [row] = await db
                .select()
                .from(runbooks)
                .where(
                    and(
                        eq(runbooks.id, id),
                        eq(runbooks.organizationId, organizationId)
                    )
                )
                .limit(1)
            return row ?? null
        })
    }

    findAny(id: string): ReturnType<RunbookRepositoryShape['findAny']> {
        return this.use(async (db) => {
            const [row] = await db
                .select()
                .from(runbooks)
                .where(eq(runbooks.id, id))
                .limit(1)
            return row ?? null
        })
    }

    listEnabledByTriggerDedupe(
        filter: Parameters<
            RunbookRepositoryShape['listEnabledByTriggerDedupe']
        >[0]
    ): ReturnType<RunbookRepositoryShape['listEnabledByTriggerDedupe']> {
        return this.use(async (db) => {
            // Tenant isolation is not optional: a dispatch without an organization
            // scope must never sweep another tenant's runbooks. The service derives
            // the organization from the request scope before calling here.
            if (filter.organizationId === undefined) return []
            const conditions = [
                eq(runbooks.enabled, true),
                eq(runbooks.triggerKind, filter.triggerKind),
                eq(runbooks.organizationId, filter.organizationId),
                sql`${runbooks.triggerConfig} ->> 'dedupeKey' is not null`,
            ]
            // Wildcard matching runs in the service over this bounded candidate
            // set; exact SQL equality would miss `*` patterns and cannot be indexed
            // safely without regex. The cap bounds any misconfiguration.
            return db
                .select()
                .from(runbooks)
                .where(and(...conditions))
                .orderBy(runbooks.createdAt)
                .limit(50)
        })
    }

    findServiceScope(
        serviceId: string
    ): ReturnType<RunbookRepositoryShape['findServiceScope']> {
        return this.use(async (db) => {
            const [row] = await db
                .select({
                    projectId: services.projectId,
                    organizationId: services.organizationId,
                })
                .from(services)
                .where(eq(services.id, serviceId))
                .limit(1)
            return row ?? null
        })
    }

    findProjectScope(
        projectId: string
    ): ReturnType<RunbookRepositoryShape['findProjectScope']> {
        return this.use(async (db) => {
            const [row] = await db
                .select({ organizationId: projects.organizationId })
                .from(projects)
                .where(eq(projects.id, projectId))
                .limit(1)
            return row ?? null
        })
    }

    create(
        input: RunbookCreateInput,
        actions: readonly RunbookActionInput[]
    ): ReturnType<RunbookRepositoryShape['create']> {
        return this.use((db) =>
            db.transaction(async (tx) => {
                const [row] = await tx
                    .insert(runbooks)
                    .values({
                        organizationId: input.organizationId,
                        projectId: input.projectId,
                        serviceId: input.serviceId,
                        name: input.name,
                        description: input.description,
                        enabled: input.enabled,
                        triggerKind: input.triggerKind,
                        triggerConfig: input.triggerConfig,
                        approvalRequired: input.approvalRequired,
                        approverUserIds: [...input.approverUserIds],
                        dryRunDefault: input.dryRunDefault,
                        retryLimit: input.retryLimit,
                        timeoutSeconds: input.timeoutSeconds,
                        createdBy: input.createdBy,
                    })
                    .returning()
                if (row === undefined) {
                    throw new Error('runbook write returned no row')
                }
                if (actions.length > 0) {
                    await tx
                        .insert(runbookActions)
                        .values(this.actionsOf(row.id, actions))
                }
                return row
            })
        )
    }

    update(
        id: string,
        expectedRowVersion: number,
        patch: RunbookUpdateInput,
        actions: readonly RunbookActionInput[] | undefined
    ): ReturnType<RunbookRepositoryShape['update']> {
        return this.use((db) =>
            db.transaction(async (tx) => {
                const [row] = await tx
                    .update(runbooks)
                    .set({
                        ...(patch.name === undefined
                            ? {}
                            : { name: patch.name }),
                        ...(patch.description === undefined
                            ? {}
                            : { description: patch.description }),
                        ...(patch.enabled === undefined
                            ? {}
                            : { enabled: patch.enabled }),
                        ...(patch.triggerKind === undefined
                            ? {}
                            : { triggerKind: patch.triggerKind }),
                        ...(patch.triggerConfig === undefined
                            ? {}
                            : { triggerConfig: patch.triggerConfig }),
                        ...(patch.approvalRequired === undefined
                            ? {}
                            : { approvalRequired: patch.approvalRequired }),
                        ...(patch.approverUserIds === undefined
                            ? {}
                            : {
                                  approverUserIds: [...patch.approverUserIds],
                              }),
                        ...(patch.dryRunDefault === undefined
                            ? {}
                            : { dryRunDefault: patch.dryRunDefault }),
                        ...(patch.retryLimit === undefined
                            ? {}
                            : { retryLimit: patch.retryLimit }),
                        ...(patch.timeoutSeconds === undefined
                            ? {}
                            : { timeoutSeconds: patch.timeoutSeconds }),
                        rowVersion: expectedRowVersion + 1,
                        updatedAt: new Date(),
                    })
                    .where(
                        and(
                            eq(runbooks.id, id),
                            eq(runbooks.rowVersion, expectedRowVersion)
                        )
                    )
                    .returning()
                if (row === undefined) return null
                if (actions !== undefined) {
                    await tx
                        .delete(runbookActions)
                        .where(eq(runbookActions.runbookId, id))
                    if (actions.length > 0) {
                        await tx
                            .insert(runbookActions)
                            .values(this.actionsOf(id, actions))
                    }
                }
                return row
            })
        )
    }

    remove(
        id: string,
        organizationId: string
    ): ReturnType<RunbookRepositoryShape['remove']> {
        return this.use(async (db) => {
            const rows = await db
                .delete(runbooks)
                .where(
                    and(
                        eq(runbooks.id, id),
                        eq(runbooks.organizationId, organizationId)
                    )
                )
                .returning({ id: runbooks.id })
            return rows.length > 0
        })
    }

    listActions(
        runbookId: string
    ): ReturnType<RunbookRepositoryShape['listActions']> {
        return this.use(async (db) =>
            db
                .select()
                .from(runbookActions)
                .where(eq(runbookActions.runbookId, runbookId))
                .orderBy(runbookActions.position)
        )
    }

    replaceActions(
        runbookId: string,
        actions: readonly RunbookActionInput[]
    ): ReturnType<RunbookRepositoryShape['replaceActions']> {
        return this.use((db) =>
            db.transaction(async (tx) => {
                await tx
                    .delete(runbookActions)
                    .where(eq(runbookActions.runbookId, runbookId))
                if (actions.length === 0) return []
                const rows = await tx
                    .insert(runbookActions)
                    .values(this.actionsOf(runbookId, actions))
                    .returning()
                return [...rows].sort(
                    (left, right) => left.position - right.position
                )
            })
        )
    }

    listRuns(
        runbookId: string,
        limit: number
    ): ReturnType<RunbookRepositoryShape['listRuns']> {
        return this.use(async (db) =>
            db
                .select()
                .from(runbookRuns)
                .where(eq(runbookRuns.runbookId, runbookId))
                .orderBy(desc(runbookRuns.createdAt))
                .limit(limit)
        )
    }

    listRunningRuns(
        runbookId: string
    ): ReturnType<RunbookRepositoryShape['listRunningRuns']> {
        return this.use(async (db) =>
            db
                .select()
                .from(runbookRuns)
                .where(
                    and(
                        eq(runbookRuns.runbookId, runbookId),
                        inArray(runbookRuns.status, [
                            'pending_approval',
                            'queued',
                            'running',
                        ])
                    )
                )
                .orderBy(desc(runbookRuns.createdAt))
        )
    }

    findRun(runId: string): ReturnType<RunbookRepositoryShape['findRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .select()
                .from(runbookRuns)
                .where(eq(runbookRuns.id, runId))
                .limit(1)
            return row ?? null
        })
    }

    listActionRuns(
        runId: string
    ): ReturnType<RunbookRepositoryShape['listActionRuns']> {
        return this.use(async (db) =>
            db
                .select()
                .from(runbookActionRuns)
                .where(eq(runbookActionRuns.runId, runId))
                .orderBy(runbookActionRuns.position)
        )
    }

    listEvents(
        runbookId: string,
        limit: number
    ): ReturnType<RunbookRepositoryShape['listEvents']> {
        return this.use(async (db) =>
            db
                .select()
                .from(runbookEvents)
                .where(eq(runbookEvents.runbookId, runbookId))
                .orderBy(desc(runbookEvents.id))
                .limit(limit)
        )
    }

    listRunEvents(
        runId: string
    ): ReturnType<RunbookRepositoryShape['listRunEvents']> {
        return this.use(async (db) =>
            db
                .select()
                .from(runbookEvents)
                .where(eq(runbookEvents.runId, runId))
                .orderBy(runbookEvents.id)
        )
    }

    createRun(
        input: RunbookRunCreateInput
    ): ReturnType<RunbookRepositoryShape['createRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .insert(runbookRuns)
                .values({
                    runbookId: input.runbookId,
                    organizationId: input.organizationId,
                    status: input.status,
                    trigger: input.trigger,
                    dryRun: input.dryRun,
                    actor: input.actor,
                    summary: input.summary,
                    ...(input.error === undefined
                        ? {}
                        : { error: input.error }),
                    ...(input.finishedAt === undefined
                        ? {}
                        : { finishedAt: input.finishedAt }),
                })
                .returning()
            if (row === undefined) {
                throw new Error('runbook run write returned no row')
            }
            return row
        })
    }

    createActionRun(
        input: RunbookActionRunCreateInput
    ): ReturnType<RunbookRepositoryShape['createActionRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .insert(runbookActionRuns)
                .values({
                    runId: input.runId,
                    actionId: input.actionId,
                    position: input.position,
                    kind: input.kind,
                    status: input.status,
                    attempts: input.attempts,
                    outcome: input.outcome,
                    error: input.error,
                    startedAt: input.startedAt,
                })
                .returning()
            if (row === undefined) {
                throw new Error('runbook action run write returned no row')
            }
            return row
        })
    }

    updateActionRun(
        id: string,
        patch: Parameters<RunbookRepositoryShape['updateActionRun']>[1]
    ): ReturnType<RunbookRepositoryShape['updateActionRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .update(runbookActionRuns)
                .set({
                    ...(patch.status === undefined
                        ? {}
                        : { status: patch.status }),
                    ...(patch.attempts === undefined
                        ? {}
                        : { attempts: patch.attempts }),
                    ...(patch.outcome === undefined
                        ? {}
                        : { outcome: patch.outcome }),
                    ...(patch.error === undefined
                        ? {}
                        : { error: patch.error }),
                    ...(patch.startedAt === undefined
                        ? {}
                        : { startedAt: patch.startedAt }),
                    ...(patch.finishedAt === undefined
                        ? {}
                        : { finishedAt: patch.finishedAt }),
                })
                .where(eq(runbookActionRuns.id, id))
                .returning()
            return row ?? null
        })
    }

    startRun(
        id: string,
        startedAt: Date
    ): ReturnType<RunbookRepositoryShape['startRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .update(runbookRuns)
                .set({ status: 'running', startedAt })
                .where(
                    and(
                        eq(runbookRuns.id, id),
                        eq(runbookRuns.status, 'queued')
                    )
                )
                .returning()
            return row ?? null
        })
    }

    queueRun(id: string): ReturnType<RunbookRepositoryShape['queueRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .update(runbookRuns)
                .set({ status: 'queued' })
                .where(
                    and(
                        eq(runbookRuns.id, id),
                        eq(runbookRuns.status, 'pending_approval')
                    )
                )
                .returning()
            return row ?? null
        })
    }

    parkRunForApproval(
        id: string
    ): ReturnType<RunbookRepositoryShape['parkRunForApproval']> {
        return this.use(async (db) => {
            const [row] = await db
                .update(runbookRuns)
                .set({ status: 'pending_approval' })
                .where(
                    and(
                        eq(runbookRuns.id, id),
                        inArray(runbookRuns.status, ['queued', 'running'])
                    )
                )
                .returning()
            return row ?? null
        })
    }

    attachApproval(
        id: string,
        approvalId: string
    ): ReturnType<RunbookRepositoryShape['attachApproval']> {
        return this.use(async (db) => {
            const [row] = await db
                .update(runbookRuns)
                .set({ approvalId })
                .where(eq(runbookRuns.id, id))
                .returning()
            return row ?? null
        })
    }

    finishRun(
        id: string,
        patch: Parameters<RunbookRepositoryShape['finishRun']>[1]
    ): ReturnType<RunbookRepositoryShape['finishRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .update(runbookRuns)
                .set({
                    status: patch.status,
                    finishedAt: patch.finishedAt,
                    ...(patch.error === undefined
                        ? {}
                        : { error: patch.error }),
                    ...(patch.summary === undefined
                        ? {}
                        : { summary: patch.summary }),
                })
                // The first terminal write wins; a reaper or a duplicate dispatch
                // cannot overwrite a settled run or a cancellation.
                .where(
                    and(
                        eq(runbookRuns.id, id),
                        notInArray(runbookRuns.status, [
                            'succeeded',
                            'partial',
                            'failed',
                            'cancelled',
                            'dry_run',
                        ])
                    )
                )
                .returning()
            return row ?? null
        })
    }

    cancelRun(
        id: string,
        finishedAt: Date
    ): ReturnType<RunbookRepositoryShape['cancelRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .update(runbookRuns)
                .set({ status: 'cancelled', finishedAt })
                .where(
                    and(
                        eq(runbookRuns.id, id),
                        inArray(runbookRuns.status, [
                            'pending_approval',
                            'queued',
                            'running',
                        ])
                    )
                )
                .returning()
            return row ?? null
        })
    }

    findActiveRunByDedupe(
        runbookId: string,
        dedupeKey: string
    ): ReturnType<RunbookRepositoryShape['findActiveRunByDedupe']> {
        return this.use(async (db) => {
            const [row] = await db
                .select()
                .from(runbookRuns)
                .where(
                    and(
                        eq(runbookRuns.runbookId, runbookId),
                        inArray(runbookRuns.status, [
                            'pending_approval',
                            'queued',
                            'running',
                        ]),
                        sql`${runbookRuns.summary} ->> 'dedupeKey' = ${dedupeKey}`
                    )
                )
                .orderBy(desc(runbookRuns.createdAt))
                .limit(1)
            return row ?? null
        })
    }

    hasRunForSlot(
        runbookId: string,
        scheduledFor: string
    ): ReturnType<RunbookRepositoryShape['hasRunForSlot']> {
        return this.use(async (db) => {
            const [row] = await db
                .select({ id: runbookRuns.id })
                .from(runbookRuns)
                .where(
                    and(
                        eq(runbookRuns.runbookId, runbookId),
                        sql`${runbookRuns.summary} ->> 'scheduledFor' = ${scheduledFor}`
                    )
                )
                .limit(1)
            return row !== undefined
        })
    }

    createApproval(
        input: RunbookApprovalCreateInput
    ): ReturnType<RunbookRepositoryShape['createApproval']> {
        return this.use(async (db) => {
            const [row] = await db
                .insert(runbookApprovals)
                .values({
                    runbookId: input.runbookId,
                    runId: input.runId,
                    actionRunId: input.actionRunId ?? null,
                    requestedBy: input.requestedBy,
                    approverUserIds: [...input.approverUserIds],
                    expiresAt: input.expiresAt,
                })
                .returning()
            if (row === undefined) {
                throw new Error('runbook approval write returned no row')
            }
            return row
        })
    }

    findApprovalForRun(
        runId: string
    ): ReturnType<RunbookRepositoryShape['findApprovalForRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .select()
                .from(runbookApprovals)
                .where(
                    and(
                        eq(runbookApprovals.runId, runId),
                        isNull(runbookApprovals.actionRunId)
                    )
                )
                .limit(1)
            return row ?? null
        })
    }

    findApprovalForActionRun(
        actionRunId: string
    ): ReturnType<RunbookRepositoryShape['findApprovalForActionRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .select()
                .from(runbookApprovals)
                .where(eq(runbookApprovals.actionRunId, actionRunId))
                .limit(1)
            return row ?? null
        })
    }

    findPendingActionApprovalForRun(
        runId: string
    ): ReturnType<RunbookRepositoryShape['findPendingActionApprovalForRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .select()
                .from(runbookApprovals)
                .where(
                    and(
                        eq(runbookApprovals.runId, runId),
                        isNotNull(runbookApprovals.actionRunId),
                        eq(runbookApprovals.status, 'pending')
                    )
                )
                .orderBy(desc(runbookApprovals.createdAt))
                .limit(1)
            return row ?? null
        })
    }

    findLatestApprovalForRun(
        runId: string
    ): ReturnType<RunbookRepositoryShape['findLatestApprovalForRun']> {
        return this.use(async (db) => {
            const [row] = await db
                .select()
                .from(runbookApprovals)
                .where(eq(runbookApprovals.runId, runId))
                .orderBy(desc(runbookApprovals.createdAt))
                .limit(1)
            return row ?? null
        })
    }

    decideApproval(
        id: string,
        patch: Parameters<RunbookRepositoryShape['decideApproval']>[1]
    ): ReturnType<RunbookRepositoryShape['decideApproval']> {
        return this.use(async (db) => {
            const [row] = await db
                .update(runbookApprovals)
                .set({
                    status: patch.status,
                    decidedBy: patch.decidedBy,
                    decidedAt: patch.decidedAt,
                    ...(patch.comment === undefined
                        ? {}
                        : { comment: patch.comment }),
                })
                .where(
                    and(
                        eq(runbookApprovals.id, id),
                        eq(runbookApprovals.status, 'pending')
                    )
                )
                .returning()
            return row ?? null
        })
    }

    listExpiredApprovals(
        now: Date
    ): ReturnType<RunbookRepositoryShape['listExpiredApprovals']> {
        return this.use(async (db) =>
            db
                .select()
                .from(runbookApprovals)
                .where(
                    and(
                        eq(runbookApprovals.status, 'pending'),
                        isNotNull(runbookApprovals.expiresAt),
                        lte(runbookApprovals.expiresAt, now)
                    )
                )
        )
    }

    appendEvent(
        input: RunbookEventInput
    ): ReturnType<RunbookRepositoryShape['appendEvent']> {
        return this.use(async (db) => {
            const [row] = await db
                .insert(runbookEvents)
                .values({
                    runId: input.runId,
                    runbookId: input.runbookId,
                    kind: input.kind,
                    actor: input.actor,
                    detail: input.detail,
                })
                .returning()
            if (row === undefined) {
                throw new Error('runbook event write returned no row')
            }
            return row
        })
    }

    findLatestSuccessfulDeployment(
        serviceId: string
    ): ReturnType<RunbookRepositoryShape['findLatestSuccessfulDeployment']> {
        return this.use(async (db) => {
            const [row] = await db
                .select({
                    id: deployments.id,
                    environment: deployments.environment,
                    environmentId: deployments.environmentId,
                    containerName: deployments.containerName,
                    metadata: deployments.metadata,
                })
                .from(deployments)
                .where(
                    and(
                        eq(deployments.serviceId, serviceId),
                        eq(deployments.status, 'success')
                    )
                )
                .orderBy(
                    desc(deployments.deployCompletedAt),
                    desc(deployments.createdAt)
                )
                .limit(1)
            return row === undefined ? null : toDeploymentSummary(row)
        })
    }

    listRecentSuccessfulDeployments(
        serviceId: string,
        limit: number
    ): ReturnType<RunbookRepositoryShape['listRecentSuccessfulDeployments']> {
        return this.use(async (db) => {
            const rows = await db
                .select({
                    id: deployments.id,
                    environment: deployments.environment,
                    environmentId: deployments.environmentId,
                    containerName: deployments.containerName,
                    metadata: deployments.metadata,
                })
                .from(deployments)
                .where(
                    and(
                        eq(deployments.serviceId, serviceId),
                        eq(deployments.status, 'success')
                    )
                )
                .orderBy(
                    desc(deployments.deployCompletedAt),
                    desc(deployments.createdAt)
                )
                .limit(limit)
            return rows.map(toDeploymentSummary)
        })
    }

    listScheduleInputs(): ReturnType<
        RunbookRepositoryShape['listScheduleInputs']
    > {
        return this.use(async (db) => {
            const [books, lastStarts] = await Promise.all([
                db
                    .select()
                    .from(runbooks)
                    .where(
                        and(
                            eq(runbooks.triggerKind, 'schedule'),
                            eq(runbooks.enabled, true)
                        )
                    ),
                db
                    .select({
                        runbookId: runbookRuns.runbookId,
                        lastRunAt: max(runbookRuns.createdAt),
                    })
                    .from(runbookRuns)
                    .where(eq(runbookRuns.trigger, 'schedule'))
                    .groupBy(runbookRuns.runbookId),
            ])
            const lastByRunbook = new Map(
                lastStarts.map((row) => [row.runbookId, row.lastRunAt])
            )
            return books.map((runbook) => ({
                runbook,
                lastRunAt: lastByRunbook.get(runbook.id) ?? null,
            }))
        })
    }
}

export class RunbookRepository extends Context.Service<
    RunbookRepository,
    RunbookRepositoryShape
>()('runtime/RunbookRepository') {
    static readonly live = RunbookRepositoryImpl
}
