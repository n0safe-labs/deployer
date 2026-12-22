import { Cause, Context, Effect } from 'effect'

import type { ProjectRole } from '@deployer/auth'
import type {
    RunbookActionKind,
    RunbookActionRow,
    RunbookApprovalRow,
    RunbookEventRow,
    RunbookRow,
    RunbookRunActor,
    RunbookRunRow,
    RunbookRunStatus,
    RunbookRunSummary,
    RunbookTriggerConfig,
    RunbookTriggerKind,
} from '@deployer/schema/global/runtime/runbook'
import { ProjectAccessRepository } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeConflict,
    RuntimeForbidden,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../../../../core/runtime.errors'
import {
    approvalGate,
    buildRunSummary,
    canDecideApproval,
    configuredDedupeKeyMatches,
    isApprovalExpired,
    nextScheduleSlot,
    normalizeActionConfig,
    redactActionConfig,
    RUNBOOK_READ_ROLES,
    RUNBOOK_WRITE_ROLES,
    runbookWarning,
    validateScheduleTrigger,
    validateWebhookTrigger,
} from '../../runbook.rules'
import { RunbookDispatchPort } from '../../runbook.ports'
import {
    RunbookRepository,
    type RunbookActionInput,
    type RunbookRepositoryRequirements,
} from '../../repositories/runbook.repository'

/**
 * Runbook management and the trigger/approval state machine.
 *
 * The executor is the only place a side effect happens; this service decides
 * WHETHER a run may happen and records that decision. In particular:
 *
 * - a run requiring approval is written `pending_approval` and never dispatched
 *   until a listed approver approves it;
 * - an empty approver list persists `approval_unavailable` (failed) and never
 *   executes;
 * - an expired approval is marked `expired` and its run `cancelled` — approval
 *   is checked, not merely displayed.
 */

export type RunbookActionView = {
    readonly id: string
    readonly position: number
    readonly kind: RunbookActionKind
    readonly config: Record<string, unknown>
    readonly continueOnFailure: boolean
    readonly retries: number
    readonly timeoutSeconds: number | null
    readonly createdAt: string
}

export type RunbookView = {
    readonly id: string
    readonly organizationId: string
    readonly projectId: string | null
    readonly serviceId: string | null
    readonly name: string
    readonly description: string
    readonly enabled: boolean
    readonly triggerKind: RunbookTriggerKind
    readonly triggerConfig: Record<string, unknown>
    readonly approvalRequired: boolean
    readonly approverUserIds: string[]
    readonly dryRunDefault: boolean
    readonly retryLimit: number
    readonly timeoutSeconds: number
    readonly rowVersion: number
    readonly createdBy: string | null
    readonly actions: RunbookActionView[]
    readonly warning: string | null
    readonly nextRunAt: string | null
    readonly createdAt: string
    readonly updatedAt: string
}

export type RunbookRunView = {
    readonly id: string
    readonly runbookId: string
    readonly organizationId: string
    readonly status: RunbookRunStatus
    readonly trigger: RunbookTriggerKind
    readonly dryRun: boolean
    readonly actor: Record<string, unknown> | null
    readonly approvalId: string | null
    readonly startedAt: string | null
    readonly finishedAt: string | null
    readonly error: string | null
    readonly summary: Record<string, unknown>
    readonly createdAt: string
}

export type RunbookActionRunView = {
    readonly id: string
    readonly runId: string
    readonly actionId: string | null
    readonly position: number
    readonly kind: RunbookActionKind
    readonly status:
        | 'pending'
        | 'running'
        | 'succeeded'
        | 'failed'
        | 'skipped'
        | 'dry_run'
        | 'unsupported'
    readonly attempts: number
    readonly outcome: Record<string, unknown> | null
    readonly error: string | null
    readonly startedAt: string | null
    readonly finishedAt: string | null
    readonly createdAt: string
}

export type RunbookApprovalView = {
    readonly id: string
    readonly runbookId: string
    readonly runId: string
    readonly actionRunId: string | null
    readonly requestedBy: string | null
    readonly approverUserIds: string[]
    readonly status: 'pending' | 'approved' | 'rejected' | 'expired'
    readonly decidedBy: string | null
    readonly decidedAt: string | null
    readonly comment: string | null
    readonly expiresAt: string | null
    readonly createdAt: string
}

export type RunbookEventView = {
    readonly id: number
    readonly runId: string | null
    readonly runbookId: string
    readonly kind: string
    readonly actor: string | null
    readonly detail: Record<string, unknown>
    readonly createdAt: string
}

export type RunbookRunDetailView = {
    readonly run: RunbookRunView
    readonly actions: RunbookActionRunView[]
    readonly approval: RunbookApprovalView | null
    readonly events: RunbookEventView[]
}

export type RunbookDispatchSystemResult = {
    readonly matched: number
    readonly runs: RunbookRunView[]
    readonly failures: {
        readonly runbookId: string
        readonly reason: string
    }[]
}

export type RunbookActionWrite = {
    readonly kind: RunbookActionKind
    readonly config: Record<string, unknown>
    readonly continueOnFailure?: boolean
    readonly retries?: number
    readonly timeoutSeconds?: number | null
}

export type RunbookCreateBody = {
    readonly name: string
    readonly description?: string
    readonly projectId?: string
    readonly serviceId?: string
    readonly enabled?: boolean
    readonly triggerKind?: RunbookTriggerKind
    readonly triggerConfig?: Record<string, unknown>
    readonly approvalRequired?: boolean
    readonly approverUserIds?: readonly string[]
    readonly dryRunDefault?: boolean
    readonly retryLimit?: number
    readonly timeoutSeconds?: number
    readonly actions?: readonly RunbookActionWrite[]
}

export type RunbookUpdateBody = {
    readonly name?: string
    readonly description?: string
    readonly enabled?: boolean
    readonly triggerKind?: RunbookTriggerKind
    readonly triggerConfig?: Record<string, unknown>
    readonly approvalRequired?: boolean
    readonly approverUserIds?: readonly string[]
    readonly dryRunDefault?: boolean
    readonly retryLimit?: number
    readonly timeoutSeconds?: number
    readonly actions?: readonly RunbookActionWrite[]
    readonly expectedRowVersion: number
}

type Requirements =
    | RunbookRepository
    | RunbookRepositoryRequirements
    | RunbookDispatchPort
    | ProjectAccessService
    | ProjectAccessRepository

const SYSTEM_RUNBOOK_ACTOR = 'system:runbook-scheduler'
const SYSTEM_ALERT_ACTOR = 'system:alert-dispatcher'
const SYSTEM_WEBHOOK_ACTOR = 'system:webhook-runner'

export type RunbookSystemTriggerKind = 'alert' | 'incident' | 'webhook'

function toActionView(action: RunbookActionRow): RunbookActionView {
    return {
        id: action.id,
        position: action.position,
        kind: action.kind as RunbookActionKind,
        config: redactActionConfig(
            action.kind as RunbookActionKind,
            action.config
        ),
        continueOnFailure: action.continueOnFailure,
        retries: action.retries,
        timeoutSeconds: action.timeoutSeconds,
        createdAt: action.createdAt.toISOString(),
    }
}

function toView(
    runbook: RunbookRow,
    actions: readonly RunbookActionRow[],
    now: Date
): RunbookView {
    const config = runbook.triggerConfig
    const next =
        runbook.triggerKind === 'schedule'
            ? nextScheduleSlot(config, now)
            : null
    return {
        id: runbook.id,
        organizationId: runbook.organizationId,
        projectId: runbook.projectId,
        serviceId: runbook.serviceId,
        name: runbook.name,
        description: runbook.description,
        enabled: runbook.enabled,
        triggerKind: runbook.triggerKind as RunbookTriggerKind,
        triggerConfig: config,
        approvalRequired: runbook.approvalRequired,
        approverUserIds: runbook.approverUserIds,
        dryRunDefault: runbook.dryRunDefault,
        retryLimit: runbook.retryLimit,
        timeoutSeconds: runbook.timeoutSeconds,
        rowVersion: runbook.rowVersion,
        createdBy: runbook.createdBy,
        actions: actions.map(toActionView),
        warning: runbookWarning({
            approvalRequired: runbook.approvalRequired,
            approverUserIds: runbook.approverUserIds,
            triggerKind: runbook.triggerKind,
            triggerConfig: config,
        }),
        nextRunAt: next?.toISOString() ?? null,
        createdAt: runbook.createdAt.toISOString(),
        updatedAt: runbook.updatedAt.toISOString(),
    }
}

function toRunView(run: RunbookRunRow): RunbookRunView {
    return {
        id: run.id,
        runbookId: run.runbookId,
        organizationId: run.organizationId,
        status: run.status as RunbookRunStatus,
        trigger: run.trigger as RunbookTriggerKind,
        dryRun: run.dryRun,
        actor: run.actor ?? null,
        approvalId: run.approvalId,
        startedAt: run.startedAt?.toISOString() ?? null,
        finishedAt: run.finishedAt?.toISOString() ?? null,
        error: run.error,
        summary: run.summary,
        createdAt: run.createdAt.toISOString(),
    }
}

function toActionRunView(row: {
    id: string
    runId: string
    actionId: string | null
    position: number
    kind: string
    status: string
    attempts: number
    outcome: unknown
    error: string | null
    startedAt: Date | null
    finishedAt: Date | null
    createdAt: Date
}): RunbookActionRunView {
    return {
        id: row.id,
        runId: row.runId,
        actionId: row.actionId,
        position: row.position,
        kind: row.kind as RunbookActionKind,
        status: row.status as RunbookActionRunView['status'],
        attempts: row.attempts,
        outcome: (row.outcome as Record<string, unknown> | null) ?? null,
        error: row.error,
        startedAt: row.startedAt?.toISOString() ?? null,
        finishedAt: row.finishedAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
    }
}

function toApprovalView(row: RunbookApprovalRow): RunbookApprovalView {
    return {
        id: row.id,
        runbookId: row.runbookId,
        runId: row.runId,
        actionRunId: row.actionRunId ?? null,
        requestedBy: row.requestedBy,
        approverUserIds: row.approverUserIds,
        status: row.status as RunbookApprovalView['status'],
        decidedBy: row.decidedBy,
        decidedAt: row.decidedAt?.toISOString() ?? null,
        comment: row.comment,
        expiresAt: row.expiresAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
    }
}

function failureReasonOf(error: unknown): string {
    if (
        typeof error === 'object' &&
        error !== null &&
        'reason' in error &&
        typeof (error as { readonly reason?: unknown }).reason === 'string'
    ) {
        return (error as { readonly reason: string }).reason
    }
    if (error instanceof Error) return error.message
    return String(error)
}

function toEventView(row: RunbookEventRow): RunbookEventView {
    return {
        id: row.id,
        runId: row.runId,
        runbookId: row.runbookId,
        kind: row.kind,
        actor: row.actor,
        detail: row.detail,
        createdAt: row.createdAt.toISOString(),
    }
}

export type RunbookServiceShape = {
    readonly list: (input: {
        readonly projectId?: string
        readonly serviceId?: string
        readonly triggerKind?: RunbookTriggerKind
        readonly limit: number
        readonly requesterId: string
    }) => Effect.Effect<RunbookView[], unknown, Requirements>
    readonly get: (input: {
        readonly id: string
        readonly requesterId: string
    }) => Effect.Effect<RunbookView, unknown, Requirements>
    readonly create: (input: {
        readonly body: RunbookCreateBody
        readonly requesterId: string
    }) => Effect.Effect<RunbookView, unknown, Requirements>
    readonly update: (input: {
        readonly id: string
        readonly body: RunbookUpdateBody
        readonly requesterId: string
    }) => Effect.Effect<RunbookView, unknown, Requirements>
    readonly remove: (input: {
        readonly id: string
        readonly requesterId: string
    }) => Effect.Effect<void, unknown, Requirements>
    readonly listActions: (input: {
        readonly id: string
        readonly requesterId: string
    }) => Effect.Effect<RunbookActionView[], unknown, Requirements>
    readonly replaceActions: (input: {
        readonly id: string
        readonly actions: readonly RunbookActionWrite[]
        readonly requesterId: string
    }) => Effect.Effect<RunbookActionView[], unknown, Requirements>
    readonly trigger: (input: {
        readonly id: string
        readonly requesterId: string
        readonly dryRun?: boolean
    }) => Effect.Effect<RunbookRunView, unknown, Requirements>
    readonly triggerSystem: (input: {
        readonly id: string
        readonly trigger: RunbookSystemTriggerKind
        readonly reason: string
        readonly dedupeKey?: string
        readonly organizationId?: string
        readonly dryRun?: boolean
    }) => Effect.Effect<RunbookRunView, unknown, Requirements>
    /**
     * The fan-out entry point for the alert/incident dispatcher. Matches enabled
     * books by trigger kind + configured dedupe key and triggers each one in
     * isolation; one refusal never hides the others.
     */
    readonly dispatchSystem: (input: {
        readonly trigger: RunbookSystemTriggerKind
        readonly dedupeKey: string
        readonly reason: string
        readonly eventType?: string
        readonly projectId?: string
        readonly serviceId?: string
        readonly organizationId?: string
    }) => Effect.Effect<RunbookDispatchSystemResult, unknown, Requirements>
    /** The clock's entry point: null when the runbook is absent/disabled/already consumed. */
    readonly triggerSchedule: (input: {
        readonly id: string
        readonly scheduledFor: Date
        readonly now: Date
    }) => Effect.Effect<RunbookRunView | null, unknown, Requirements>
    readonly approve: (input: {
        readonly id: string
        readonly runId: string
        readonly requesterId: string
        readonly comment?: string
    }) => Effect.Effect<RunbookRunView, unknown, Requirements>
    readonly reject: (input: {
        readonly id: string
        readonly runId: string
        readonly requesterId: string
        readonly comment?: string
    }) => Effect.Effect<RunbookRunView, unknown, Requirements>
    readonly listRuns: (input: {
        readonly id: string
        readonly limit: number
        readonly requesterId: string
    }) => Effect.Effect<RunbookRunView[], unknown, Requirements>
    readonly getRun: (input: {
        readonly id: string
        readonly runId: string
        readonly requesterId: string
    }) => Effect.Effect<RunbookRunDetailView, unknown, Requirements>
    readonly cancel: (input: {
        readonly id: string
        readonly runId: string
        readonly requesterId: string
    }) => Effect.Effect<RunbookRunView, unknown, Requirements>
    /** Expire every pending approval past its deadline; the clock calls this each cycle. */
    readonly expireStaleApprovals: (input: {
        readonly now: Date
    }) => Effect.Effect<number, never, Requirements>
}

export class RunbookService extends Context.Service<
    RunbookService,
    RunbookServiceShape
>()('runtime/RunbookService') {
    static readonly live = class RunbookServiceImpl implements RunbookServiceShape {
        private assertRunbookAccess(
            runbook: RunbookRow,
            requesterId: string,
            roles: readonly ProjectRole[]
        ): Effect.Effect<
            void,
            unknown,
            | RunbookRepository
            | RunbookRepositoryRequirements
            | ProjectAccessService
            | ProjectAccessRepository
        > {
            return Effect.gen(function* () {
                if (runbook.serviceId !== null) {
                    const repository = yield* RunbookRepository
                    const scope = yield* repository
                        .findServiceScope(runbook.serviceId)
                        .pipe(Effect.orDie)
                    if (scope === null) {
                        return yield* new RuntimeNotFound({
                            reason: `Service '${runbook.serviceId}' not found`,
                        })
                    }
                    const access = yield* ProjectAccessService
                    yield* access.assertProjectAccess(
                        scope.projectId,
                        requesterId,
                        roles
                    )
                    return
                }
                if (runbook.projectId !== null) {
                    const access = yield* ProjectAccessService
                    yield* access.assertProjectAccess(
                        runbook.projectId,
                        requesterId,
                        roles
                    )
                }
                // An organization-level runbook has no project to delegate; the
                // controller's platform-role gate is its authority.
            })
        }

        private loadForRead(
            id: string,
            requesterId: string
        ): Effect.Effect<
            RunbookRow,
            unknown,
            | RunbookRepository
            | RunbookRepositoryRequirements
            | ProjectAccessService
            | ProjectAccessRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RunbookRepository
                const runbook = yield* repository
                    .find(id, currentOrganizationId())
                    .pipe(Effect.orDie)
                if (runbook === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Runbook '${id}' not found`,
                    })
                }
                yield* this.assertRunbookAccess(
                    runbook,
                    requesterId,
                    RUNBOOK_READ_ROLES
                )
                return runbook
            })
        }

        private loadForWrite(
            id: string,
            requesterId: string
        ): Effect.Effect<
            RunbookRow,
            unknown,
            | RunbookRepository
            | RunbookRepositoryRequirements
            | ProjectAccessService
            | ProjectAccessRepository
        > {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RunbookRepository
                const runbook = yield* repository
                    .find(id, currentOrganizationId())
                    .pipe(Effect.orDie)
                if (runbook === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Runbook '${id}' not found`,
                    })
                }
                yield* this.assertRunbookAccess(
                    runbook,
                    requesterId,
                    RUNBOOK_WRITE_ROLES
                )
                return runbook
            })
        }

        private normalizeActions(
            actions: readonly RunbookActionWrite[]
        ):
            | { readonly ok: true; readonly actions: RunbookActionInput[] }
            | { readonly ok: false; readonly reason: string } {
            const normalized: RunbookActionInput[] = []
            for (const [index, action] of actions.entries()) {
                const result = normalizeActionConfig(action.kind, action.config)
                if (!result.ok) {
                    return {
                        ok: false,
                        reason: `action ${String(index + 1)} (${action.kind}): ${result.reason}`,
                    }
                }
                const retries = action.retries ?? 0
                if (!Number.isInteger(retries) || retries < 0 || retries > 20) {
                    return {
                        ok: false,
                        reason: `action ${String(index + 1)} (${action.kind}): retries must be between 0 and 20`,
                    }
                }
                const timeoutSeconds = action.timeoutSeconds ?? null
                if (
                    timeoutSeconds !== null &&
                    (!Number.isInteger(timeoutSeconds) ||
                        timeoutSeconds < 1 ||
                        timeoutSeconds > 86_400)
                ) {
                    return {
                        ok: false,
                        reason: `action ${String(index + 1)} (${action.kind}): timeoutSeconds must be between 1 and 86400`,
                    }
                }
                normalized.push({
                    kind: action.kind,
                    config: result.config,
                    continueOnFailure: action.continueOnFailure ?? false,
                    // The runbook cap is applied at execution time, so a later
                    // policy change applies to the next run, not the stored row.
                    retries,
                    timeoutSeconds,
                })
            }
            return { ok: true, actions: normalized }
        }

        private validateTrigger(input: {
            readonly triggerKind: RunbookTriggerKind
            readonly triggerConfig: RunbookTriggerConfig
        }): string | null {
            if (input.triggerKind === 'schedule') {
                const validated = validateScheduleTrigger(input.triggerConfig)
                return validated.ok ? null : validated.reason
            }
            if (input.triggerKind === 'webhook') {
                const validated = validateWebhookTrigger(input.triggerConfig)
                return validated.ok ? null : validated.reason
            }
            return null
        }

        private resolveScope(input: {
            readonly projectId?: string
            readonly serviceId?: string
        }): Effect.Effect<
            {
                readonly organizationId: string
                readonly projectId: string | null
                readonly serviceId: string | null
            },
            unknown,
            RunbookRepository | RunbookRepositoryRequirements
        > {
            return Effect.gen(function* () {
                const repository = yield* RunbookRepository
                const organizationId = currentOrganizationId()
                if (input.serviceId !== undefined) {
                    const scope = yield* repository
                        .findServiceScope(input.serviceId)
                        .pipe(Effect.orDie)
                    if (scope?.organizationId !== organizationId) {
                        return yield* new RuntimeNotFound({
                            reason: `Service '${input.serviceId}' not found`,
                        })
                    }
                    if (
                        input.projectId !== undefined &&
                        input.projectId !== scope.projectId
                    ) {
                        return yield* new RuntimeInvalid({
                            reason: 'serviceId belongs to a different project than projectId',
                        })
                    }
                    return {
                        organizationId: scope.organizationId,
                        projectId: scope.projectId,
                        serviceId: input.serviceId,
                    }
                }
                if (input.projectId !== undefined) {
                    const scope = yield* repository
                        .findProjectScope(input.projectId)
                        .pipe(Effect.orDie)
                    if (scope?.organizationId !== organizationId) {
                        return yield* new RuntimeNotFound({
                            reason: `Project '${input.projectId}' not found`,
                        })
                    }
                    return {
                        organizationId: scope.organizationId,
                        projectId: input.projectId,
                        serviceId: null,
                    }
                }
                return {
                    organizationId,
                    projectId: null,
                    serviceId: null,
                }
            })
        }

        private startRun(input: {
            readonly runbook: RunbookRow
            readonly trigger: RunbookTriggerKind
            readonly actor: RunbookRunActor
            readonly dryRun: boolean
            readonly summary: RunbookRunSummary
        }): Effect.Effect<
            RunbookRunRow,
            unknown,
            | RunbookRepository
            | RunbookRepositoryRequirements
            | RunbookDispatchPort
        > {
            return Effect.gen(function* () {
                const repository = yield* RunbookRepository
                const gate = approvalGate({
                    approvalRequired: input.runbook.approvalRequired,
                    approvers: input.runbook.approverUserIds,
                    dryRun: input.dryRun,
                    now: new Date(),
                    ttlSeconds:
                        typeof input.runbook.triggerConfig
                            .approvalTtlSeconds === 'number'
                            ? input.runbook.triggerConfig.approvalTtlSeconds
                            : undefined,
                })
                const actorName =
                    input.actor.userId ?? input.actor.systemActor ?? null

                if (gate.kind === 'unavailable') {
                    const now = new Date()
                    const run = yield* repository
                        .createRun({
                            runbookId: input.runbook.id,
                            organizationId: input.runbook.organizationId,
                            status: 'failed',
                            trigger: input.trigger,
                            dryRun: input.dryRun,
                            actor: input.actor,
                            summary: input.summary,
                            error: gate.reason,
                            finishedAt: now,
                        })
                        .pipe(Effect.orDie)
                    yield* repository
                        .appendEvent({
                            runId: run.id,
                            runbookId: input.runbook.id,
                            kind: 'runbook.approval-unavailable',
                            actor: actorName,
                            detail: { reason: gate.reason },
                        })
                        .pipe(Effect.orDie)
                    yield* repository
                        .appendEvent({
                            runId: run.id,
                            runbookId: input.runbook.id,
                            kind: 'runbook.finished',
                            actor: actorName,
                            detail: {
                                status: 'failed',
                                error: gate.reason,
                            },
                        })
                        .pipe(Effect.orDie)
                    return run
                }

                if (gate.kind === 'request_approval') {
                    const run = yield* repository
                        .createRun({
                            runbookId: input.runbook.id,
                            organizationId: input.runbook.organizationId,
                            status: 'pending_approval',
                            trigger: input.trigger,
                            dryRun: input.dryRun,
                            actor: input.actor,
                            summary: input.summary,
                        })
                        .pipe(Effect.orDie)
                    const approval = yield* repository
                        .createApproval({
                            runbookId: input.runbook.id,
                            runId: run.id,
                            requestedBy: input.actor.userId ?? null,
                            approverUserIds: input.runbook.approverUserIds,
                            expiresAt: gate.expiresAt,
                        })
                        .pipe(Effect.orDie)
                    const attached =
                        (yield* repository
                            .attachApproval(run.id, approval.id)
                            .pipe(Effect.orDie)) ?? run
                    yield* repository
                        .appendEvent({
                            runId: run.id,
                            runbookId: input.runbook.id,
                            kind: 'runbook.approval-requested',
                            actor: actorName,
                            detail: {
                                approvalId: approval.id,
                                approvers: approval.approverUserIds,
                                expiresAt: approval.expiresAt?.toISOString(),
                            },
                        })
                        .pipe(Effect.orDie)
                    return attached
                }

                const run = yield* repository
                    .createRun({
                        runbookId: input.runbook.id,
                        organizationId: input.runbook.organizationId,
                        status: 'queued',
                        trigger: input.trigger,
                        dryRun: input.dryRun,
                        actor: input.actor,
                        summary: input.summary,
                    })
                    .pipe(Effect.orDie)
                yield* repository
                    .appendEvent({
                        runId: run.id,
                        runbookId: input.runbook.id,
                        kind: 'runbook.triggered',
                        actor: actorName,
                        detail: {
                            trigger: input.trigger,
                            dryRun: input.dryRun,
                            ...(input.actor.reason === undefined
                                ? {}
                                : { reason: input.actor.reason }),
                            ...(input.summary.dedupeKey === undefined
                                ? {}
                                : { dedupeKey: input.summary.dedupeKey }),
                            ...(input.summary.scheduledFor === undefined
                                ? {}
                                : {
                                      scheduledFor: input.summary.scheduledFor,
                                  }),
                        },
                    })
                    .pipe(Effect.orDie)
                const dispatch = yield* RunbookDispatchPort
                dispatch.dispatch(run.id)
                return run
            })
        }

        private expireRunApproval(
            run: RunbookRunRow,
            now: Date
        ): Effect.Effect<
            RunbookRunRow,
            never,
            RunbookRepository | RunbookRepositoryRequirements
        > {
            return Effect.gen(function* () {
                if (run.status !== 'pending_approval') return run
                const repository = yield* RunbookRepository
                let approval = yield* repository
                    .findApprovalForRun(run.id)
                    .pipe(Effect.orDie)
                if (approval === null) {
                    approval = yield* repository
                        .findPendingActionApprovalForRun(run.id)
                        .pipe(Effect.orElseSucceed(() => null))
                }
                if (approval === null) return run
                if (!isApprovalExpired(approval.expiresAt, now)) return run
                const expired = yield* repository
                    .decideApproval(approval.id, {
                        status: 'expired',
                        decidedBy: null,
                        decidedAt: now,
                    })
                    .pipe(Effect.orDie)
                if (expired === null) return run
                if (typeof approval.actionRunId === 'string') {
                    yield* repository
                        .updateActionRun(approval.actionRunId, {
                            status: 'failed',
                            error: 'approval expired before the action could run',
                            finishedAt: now,
                        })
                        .pipe(Effect.ignore)
                    yield* repository
                        .appendEvent({
                            runId: run.id,
                            runbookId: run.runbookId,
                            kind: 'runbook.action-finished',
                            actor: null,
                            detail: {
                                actionRunId: approval.actionRunId,
                                kind: 'approval',
                                status: 'failed',
                                error: 'approval expired before the action could run',
                            },
                        })
                        .pipe(Effect.ignore)
                }
                const cancelled = yield* repository
                    .cancelRun(run.id, now)
                    .pipe(Effect.orDie)
                yield* repository
                    .appendEvent({
                        runId: run.id,
                        runbookId: run.runbookId,
                        kind: 'runbook.approval-expired',
                        actor: null,
                        detail: {
                            approvalId: approval.id,
                            expiresAt: approval.expiresAt?.toISOString(),
                        },
                    })
                    .pipe(Effect.orDie)
                if (cancelled !== null) {
                    yield* repository
                        .appendEvent({
                            runId: run.id,
                            runbookId: run.runbookId,
                            kind: 'runbook.status-changed',
                            actor: null,
                            detail: {
                                status: 'cancelled',
                                reason: 'approval-expired',
                            },
                        })
                        .pipe(Effect.orDie)
                }
                return cancelled ?? run
            })
        }

        private decide(input: {
            readonly id: string
            readonly runId: string
            readonly requesterId: string
            readonly comment?: string
            readonly approve: boolean
        }): Effect.Effect<RunbookRunView, unknown, Requirements> {
            return Effect.gen({ self: this }, function* () {
                const runbook = yield* this.loadForWrite(
                    input.id,
                    input.requesterId
                )
                const repository = yield* RunbookRepository
                const run = yield* repository
                    .findRun(input.runId)
                    .pipe(Effect.orDie)
                if (run?.runbookId !== runbook.id) {
                    return yield* new RuntimeNotFound({
                        reason: `Run '${input.runId}' not found on this runbook`,
                    })
                }
                if (run.status !== 'pending_approval') {
                    return yield* new RuntimeConflict({
                        reason: `Run '${run.id}' is '${run.status}', not waiting for approval`,
                    })
                }
                let approval = yield* repository
                    .findApprovalForRun(run.id)
                    .pipe(Effect.orDie)
                if (approval === null) {
                    approval = yield* repository
                        .findPendingActionApprovalForRun(run.id)
                        .pipe(Effect.orElseSucceed(() => null))
                }
                if (approval === null) {
                    return yield* new RuntimeConflict({
                        reason: `Run '${run.id}' has no approval row`,
                    })
                }
                const now = new Date()
                const decision = canDecideApproval({
                    status: approval.status as
                        'pending' | 'approved' | 'rejected' | 'expired',
                    approvers: approval.approverUserIds,
                    expiresAt: approval.expiresAt,
                    userId: input.requesterId,
                    now,
                })
                if (!decision.ok) {
                    if (decision.code === 'expired') {
                        yield* this.expireRunApproval(run, now)
                        return yield* new RuntimeConflict({
                            reason: decision.reason,
                        })
                    }
                    if (decision.code === 'not_approver') {
                        return yield* new RuntimeForbidden({
                            reason: decision.reason,
                        })
                    }
                    return yield* new RuntimeConflict({
                        reason: decision.reason,
                    })
                }

                const decided = yield* repository
                    .decideApproval(approval.id, {
                        status: input.approve ? 'approved' : 'rejected',
                        decidedBy: input.requesterId,
                        decidedAt: now,
                        ...(input.comment === undefined
                            ? {}
                            : { comment: input.comment }),
                    })
                    .pipe(Effect.orDie)
                if (decided === null) {
                    return yield* new RuntimeConflict({
                        reason: 'The approval changed before this decision; reload and retry',
                    })
                }
                yield* repository
                    .appendEvent({
                        runId: run.id,
                        runbookId: runbook.id,
                        kind: input.approve
                            ? 'runbook.approval-approved'
                            : 'runbook.approval-rejected',
                        actor: input.requesterId,
                        detail: {
                            approvalId: approval.id,
                            ...(input.comment === undefined
                                ? {}
                                : { comment: input.comment }),
                        },
                    })
                    .pipe(Effect.orDie)

                if (!input.approve) {
                    if (typeof approval.actionRunId === 'string') {
                        yield* repository
                            .updateActionRun(approval.actionRunId, {
                                status: 'failed',
                                error: `approval rejected by ${input.requesterId}`,
                                finishedAt: now,
                            })
                            .pipe(Effect.ignore)
                        yield* repository
                            .appendEvent({
                                runId: run.id,
                                runbookId: runbook.id,
                                kind: 'runbook.action-finished',
                                actor: input.requesterId,
                                detail: {
                                    actionRunId: approval.actionRunId,
                                    kind: 'approval',
                                    status: 'failed',
                                    error: `approval rejected by ${input.requesterId}`,
                                },
                            })
                            .pipe(Effect.ignore)
                    }
                    const cancelled = yield* repository
                        .cancelRun(run.id, now)
                        .pipe(Effect.orDie)
                    if (cancelled === null) {
                        return yield* new RuntimeConflict({
                            reason: 'The run is no longer cancellable',
                        })
                    }
                    yield* repository
                        .appendEvent({
                            runId: run.id,
                            runbookId: runbook.id,
                            kind: 'runbook.status-changed',
                            actor: input.requesterId,
                            detail: {
                                status: 'cancelled',
                                reason: 'approval-rejected',
                            },
                        })
                        .pipe(Effect.orDie)
                    return toRunView(cancelled)
                }

                const queued = yield* repository
                    .queueRun(run.id)
                    .pipe(Effect.orDie)
                if (queued === null) {
                    return yield* new RuntimeConflict({
                        reason: 'The run is no longer waiting for approval',
                    })
                }
                yield* repository
                    .appendEvent({
                        runId: run.id,
                        runbookId: runbook.id,
                        kind: 'runbook.status-changed',
                        actor: input.requesterId,
                        detail: {
                            status: 'queued',
                            reason: 'approval-approved',
                        },
                    })
                    .pipe(Effect.orDie)
                const dispatch = yield* RunbookDispatchPort
                dispatch.dispatch(run.id)
                return toRunView(queued)
            })
        }

        list(
            input: Parameters<RunbookServiceShape['list']>[0]
        ): ReturnType<RunbookServiceShape['list']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RunbookRepository
                if (input.serviceId !== undefined) {
                    const scope = yield* repository
                        .findServiceScope(input.serviceId)
                        .pipe(Effect.orDie)
                    if (scope?.organizationId !== currentOrganizationId()) {
                        return yield* new RuntimeNotFound({
                            reason: `Service '${input.serviceId}' not found`,
                        })
                    }
                    const access = yield* ProjectAccessService
                    yield* access.assertProjectAccess(
                        scope.projectId,
                        input.requesterId,
                        RUNBOOK_READ_ROLES
                    )
                } else if (input.projectId !== undefined) {
                    const scope = yield* repository
                        .findProjectScope(input.projectId)
                        .pipe(Effect.orDie)
                    if (scope?.organizationId !== currentOrganizationId()) {
                        return yield* new RuntimeNotFound({
                            reason: `Project '${input.projectId}' not found`,
                        })
                    }
                    const access = yield* ProjectAccessService
                    yield* access.assertProjectAccess(
                        input.projectId,
                        input.requesterId,
                        RUNBOOK_READ_ROLES
                    )
                }
                const rows = yield* repository
                    .list({
                        organizationId: currentOrganizationId(),
                        ...(input.projectId === undefined
                            ? {}
                            : { projectId: input.projectId }),
                        ...(input.serviceId === undefined
                            ? {}
                            : { serviceId: input.serviceId }),
                        ...(input.triggerKind === undefined
                            ? {}
                            : { triggerKind: input.triggerKind }),
                        limit: input.limit,
                    })
                    .pipe(Effect.orDie)
                const now = new Date()
                const views: RunbookView[] = []
                for (const row of rows) {
                    const actions = yield* repository
                        .listActions(row.id)
                        .pipe(Effect.orDie)
                    views.push(toView(row, actions, now))
                }
                return views
            })
        }

        get(
            input: Parameters<RunbookServiceShape['get']>[0]
        ): ReturnType<RunbookServiceShape['get']> {
            return Effect.gen({ self: this }, function* () {
                const runbook = yield* this.loadForRead(
                    input.id,
                    input.requesterId
                )
                const repository = yield* RunbookRepository
                const actions = yield* repository
                    .listActions(runbook.id)
                    .pipe(Effect.orDie)
                return toView(runbook, actions, new Date())
            })
        }

        create(
            input: Parameters<RunbookServiceShape['create']>[0]
        ): ReturnType<RunbookServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RunbookRepository
                const body = input.body
                const scope = yield* this.resolveScope({
                    ...(body.projectId === undefined
                        ? {}
                        : { projectId: body.projectId }),
                    ...(body.serviceId === undefined
                        ? {}
                        : { serviceId: body.serviceId }),
                })
                if (scope.projectId !== null) {
                    const access = yield* ProjectAccessService
                    yield* access.assertProjectAccess(
                        scope.projectId,
                        input.requesterId,
                        RUNBOOK_WRITE_ROLES
                    )
                }
                const triggerKind = body.triggerKind ?? 'manual'
                const triggerConfig = (body.triggerConfig ??
                    {}) as RunbookTriggerConfig
                const triggerRefusal = this.validateTrigger({
                    triggerKind,
                    triggerConfig,
                })
                if (triggerRefusal !== null) {
                    return yield* new RuntimeInvalid({
                        reason: triggerRefusal,
                    })
                }
                const normalized = this.normalizeActions(body.actions ?? [])
                if (!normalized.ok) {
                    return yield* new RuntimeInvalid({
                        reason: normalized.reason,
                    })
                }
                const created = yield* repository
                    .create(
                        {
                            organizationId: scope.organizationId,
                            projectId: scope.projectId,
                            serviceId: scope.serviceId,
                            name: body.name,
                            description: body.description ?? '',
                            enabled: body.enabled ?? true,
                            triggerKind,
                            triggerConfig,
                            approvalRequired: body.approvalRequired ?? false,
                            approverUserIds: body.approverUserIds ?? [],
                            dryRunDefault: body.dryRunDefault ?? false,
                            retryLimit: body.retryLimit ?? 0,
                            timeoutSeconds: body.timeoutSeconds ?? 300,
                            createdBy: input.requesterId,
                        },
                        normalized.actions
                    )
                    .pipe(Effect.orDie)
                yield* repository
                    .appendEvent({
                        runId: null,
                        runbookId: created.id,
                        kind: 'runbook.created',
                        actor: input.requesterId,
                        detail: {
                            name: created.name,
                            triggerKind,
                            actionCount: normalized.actions.length,
                        },
                    })
                    .pipe(Effect.orDie)
                return toView(
                    created,
                    yield* repository
                        .listActions(created.id)
                        .pipe(Effect.orDie),
                    new Date()
                )
            })
        }

        update(
            input: Parameters<RunbookServiceShape['update']>[0]
        ): ReturnType<RunbookServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const current = yield* this.loadForWrite(
                    input.id,
                    input.requesterId
                )
                const body = input.body
                const triggerKind =
                    body.triggerKind ??
                    (current.triggerKind as RunbookTriggerKind)
                const triggerConfig = (body.triggerConfig ??
                    current.triggerConfig) as RunbookTriggerConfig
                const triggerRefusal = this.validateTrigger({
                    triggerKind,
                    triggerConfig,
                })
                if (triggerRefusal !== null) {
                    return yield* new RuntimeInvalid({
                        reason: triggerRefusal,
                    })
                }
                const normalized =
                    body.actions === undefined
                        ? undefined
                        : this.normalizeActions(body.actions)
                if (normalized !== undefined && !normalized.ok) {
                    return yield* new RuntimeInvalid({
                        reason: normalized.reason,
                    })
                }
                const repository = yield* RunbookRepository
                const updated = yield* repository
                    .update(
                        input.id,
                        body.expectedRowVersion,
                        {
                            ...(body.name === undefined
                                ? {}
                                : { name: body.name }),
                            ...(body.description === undefined
                                ? {}
                                : { description: body.description }),
                            ...(body.enabled === undefined
                                ? {}
                                : { enabled: body.enabled }),
                            ...(body.triggerKind === undefined
                                ? {}
                                : { triggerKind: body.triggerKind }),
                            ...(body.triggerConfig === undefined
                                ? {}
                                : { triggerConfig }),
                            ...(body.approvalRequired === undefined
                                ? {}
                                : {
                                      approvalRequired: body.approvalRequired,
                                  }),
                            ...(body.approverUserIds === undefined
                                ? {}
                                : {
                                      approverUserIds: body.approverUserIds,
                                  }),
                            ...(body.dryRunDefault === undefined
                                ? {}
                                : { dryRunDefault: body.dryRunDefault }),
                            ...(body.retryLimit === undefined
                                ? {}
                                : { retryLimit: body.retryLimit }),
                            ...(body.timeoutSeconds === undefined
                                ? {}
                                : { timeoutSeconds: body.timeoutSeconds }),
                        },
                        normalized === undefined
                            ? undefined
                            : normalized.actions
                    )
                    .pipe(Effect.orDie)
                if (updated === null) {
                    return yield* new RuntimeConflict({
                        reason: 'The runbook changed since it was read; reload it and retry',
                    })
                }
                yield* repository
                    .appendEvent({
                        runId: null,
                        runbookId: updated.id,
                        kind: 'runbook.updated',
                        actor: input.requesterId,
                        detail: {
                            rowVersion: updated.rowVersion,
                            actionsReplaced:
                                normalized === undefined
                                    ? false
                                    : normalized.actions.length,
                        },
                    })
                    .pipe(Effect.orDie)
                return toView(
                    updated,
                    yield* repository
                        .listActions(updated.id)
                        .pipe(Effect.orDie),
                    new Date()
                )
            })
        }

        remove(
            input: Parameters<RunbookServiceShape['remove']>[0]
        ): ReturnType<RunbookServiceShape['remove']> {
            return Effect.gen({ self: this }, function* () {
                yield* this.loadForWrite(input.id, input.requesterId)
                const repository = yield* RunbookRepository
                yield* repository
                    .remove(input.id, currentOrganizationId())
                    .pipe(Effect.orDie)
            })
        }

        listActions(
            input: Parameters<RunbookServiceShape['listActions']>[0]
        ): ReturnType<RunbookServiceShape['listActions']> {
            return Effect.gen({ self: this }, function* () {
                const runbook = yield* this.loadForRead(
                    input.id,
                    input.requesterId
                )
                const repository = yield* RunbookRepository
                const actions = yield* repository
                    .listActions(runbook.id)
                    .pipe(Effect.orDie)
                return actions.map(toActionView)
            })
        }

        replaceActions(
            input: Parameters<RunbookServiceShape['replaceActions']>[0]
        ): ReturnType<RunbookServiceShape['replaceActions']> {
            return Effect.gen({ self: this }, function* () {
                const runbook = yield* this.loadForWrite(
                    input.id,
                    input.requesterId
                )
                const normalized = this.normalizeActions(input.actions)
                if (!normalized.ok) {
                    return yield* new RuntimeInvalid({
                        reason: normalized.reason,
                    })
                }
                const repository = yield* RunbookRepository
                const rows = yield* repository
                    .replaceActions(runbook.id, normalized.actions)
                    .pipe(Effect.orDie)
                yield* repository
                    .appendEvent({
                        runId: null,
                        runbookId: runbook.id,
                        kind: 'runbook.updated',
                        actor: input.requesterId,
                        detail: {
                            actionsReplaced: rows.length,
                        },
                    })
                    .pipe(Effect.orDie)
                return rows.map(toActionView)
            })
        }

        trigger(
            input: Parameters<RunbookServiceShape['trigger']>[0]
        ): ReturnType<RunbookServiceShape['trigger']> {
            return Effect.gen({ self: this }, function* () {
                const runbook = yield* this.loadForWrite(
                    input.id,
                    input.requesterId
                )
                if (!runbook.enabled) {
                    return yield* new RuntimeConflict({
                        reason: `Runbook '${runbook.name}' is disabled`,
                    })
                }
                const dryRun = input.dryRun ?? runbook.dryRunDefault
                const run = yield* this.startRun({
                    runbook,
                    trigger: 'manual',
                    actor: { userId: input.requesterId },
                    dryRun,
                    summary: buildRunSummary({ actionStatuses: [] }),
                })
                return toRunView(run)
            })
        }

        triggerSystem(
            input: Parameters<RunbookServiceShape['triggerSystem']>[0]
        ): ReturnType<RunbookServiceShape['triggerSystem']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RunbookRepository
                const runbook = yield* repository
                    .findAny(input.id)
                    .pipe(Effect.orDie)
                if (runbook === null) {
                    return yield* new RuntimeNotFound({
                        reason: `Runbook '${input.id}' not found`,
                    })
                }
                if (
                    input.organizationId !== undefined &&
                    runbook.organizationId !== input.organizationId
                ) {
                    return yield* new RuntimeConflict({
                        reason: `Runbook '${runbook.name}' belongs to a different organization`,
                    })
                }
                if (!runbook.enabled) {
                    return yield* new RuntimeConflict({
                        reason: `Runbook '${runbook.name}' is disabled`,
                    })
                }
                if (runbook.triggerKind !== input.trigger) {
                    return yield* new RuntimeConflict({
                        reason: `Runbook '${runbook.name}' is configured for '${runbook.triggerKind}' triggers, not '${input.trigger}'`,
                    })
                }
                const configuredKey = runbook.triggerConfig.dedupeKey
                if (
                    typeof configuredKey === 'string' &&
                    configuredKey.length > 0 &&
                    input.dedupeKey !== undefined &&
                    !configuredDedupeKeyMatches(
                        runbook.triggerConfig,
                        input.dedupeKey
                    )
                ) {
                    return yield* new RuntimeConflict({
                        reason: `Runbook '${runbook.name}' matches dedupe key '${configuredKey}'`,
                    })
                }
                const systemActor =
                    input.trigger === 'webhook'
                        ? SYSTEM_WEBHOOK_ACTOR
                        : SYSTEM_ALERT_ACTOR
                if (input.dedupeKey !== undefined) {
                    const existing = yield* repository
                        .findActiveRunByDedupe(runbook.id, input.dedupeKey)
                        .pipe(Effect.orDie)
                    if (existing !== null) {
                        yield* repository
                            .appendEvent({
                                runId: existing.id,
                                runbookId: runbook.id,
                                kind: 'runbook.trigger-deduped',
                                actor: systemActor,
                                detail: {
                                    dedupeKey: input.dedupeKey,
                                    trigger: input.trigger,
                                },
                            })
                            .pipe(Effect.orDie)
                        return toRunView(existing)
                    }
                }
                const run = yield* this.startRun({
                    runbook,
                    trigger: input.trigger,
                    actor: {
                        systemActor,
                        source: input.trigger,
                        reason: input.reason,
                    },
                    dryRun: input.dryRun ?? runbook.dryRunDefault,
                    summary: buildRunSummary({
                        actionStatuses: [],
                        ...(input.dedupeKey === undefined
                            ? {}
                            : { dedupeKey: input.dedupeKey }),
                    }),
                })
                return toRunView(run)
            })
        }

        dispatchSystem(
            input: Parameters<RunbookServiceShape['dispatchSystem']>[0]
        ): ReturnType<RunbookServiceShape['dispatchSystem']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RunbookRepository
                // Tenant isolation: derive/verify the organization scope before any
                // candidate read. A request with no derivable organization matches
                // nothing rather than sweeping every tenant's organization runbooks.
                let organizationId = input.organizationId
                let resolvedProjectId = input.projectId ?? null
                if (input.serviceId !== undefined) {
                    const scope = yield* repository
                        .findServiceScope(input.serviceId)
                        .pipe(Effect.orDie)
                    if (scope === null) {
                        return { matched: 0, runs: [], failures: [] }
                    }
                    if (
                        organizationId !== undefined &&
                        organizationId !== scope.organizationId
                    ) {
                        return { matched: 0, runs: [], failures: [] }
                    }
                    if (
                        input.projectId !== undefined &&
                        input.projectId !== scope.projectId
                    ) {
                        return { matched: 0, runs: [], failures: [] }
                    }
                    organizationId = scope.organizationId
                    resolvedProjectId = scope.projectId
                } else if (input.projectId !== undefined) {
                    const scope = yield* repository
                        .findProjectScope(input.projectId)
                        .pipe(Effect.orDie)
                    if (scope === null) {
                        return { matched: 0, runs: [], failures: [] }
                    }
                    if (
                        organizationId !== undefined &&
                        organizationId !== scope.organizationId
                    ) {
                        return { matched: 0, runs: [], failures: [] }
                    }
                    organizationId = scope.organizationId
                }
                if (organizationId === undefined) {
                    return { matched: 0, runs: [], failures: [] }
                }

                const rawCandidates = yield* repository
                    .listEnabledByTriggerDedupe({
                        triggerKind: input.trigger,
                        dedupeKey: input.dedupeKey,
                        organizationId,
                    })
                    .pipe(Effect.orDie)
                // The repository returns a bounded candidate set for this tenant;
                // wildcard/exact scope filtering happens here over the configured
                // triggerConfig key, and a missing key never matches.
                const candidates = rawCandidates.filter((candidate) => {
                    if (candidate.organizationId !== organizationId)
                        return false
                    // Organization-wide runbooks (no project/service scope) match
                    // within their tenant; a scoped runbook only matches a request
                    // carrying the same scope, never a sibling project's alert.
                    if (
                        candidate.serviceId !== null &&
                        candidate.serviceId !== input.serviceId
                    ) {
                        return false
                    }
                    if (
                        candidate.projectId !== null &&
                        (resolvedProjectId === null ||
                            candidate.projectId !== resolvedProjectId)
                    ) {
                        return false
                    }
                    if (
                        typeof candidate.triggerConfig.dedupeKey !== 'string' ||
                        candidate.triggerConfig.dedupeKey.length === 0
                    ) {
                        return false
                    }
                    return configuredDedupeKeyMatches(
                        candidate.triggerConfig,
                        input.dedupeKey
                    )
                })
                if (candidates.length === 0) {
                    return { matched: 0, runs: [], failures: [] }
                }

                const runs: RunbookRunView[] = []
                const failures: {
                    readonly runbookId: string
                    readonly reason: string
                }[] = []
                for (const candidate of candidates) {
                    const outcome = yield* this.triggerSystem({
                        id: candidate.id,
                        trigger: input.trigger,
                        reason: input.reason,
                        dedupeKey: input.dedupeKey,
                        organizationId,
                    }).pipe(
                        Effect.map((run) => ({
                            ok: true as const,
                            run,
                        })),
                        Effect.catchCause((cause) =>
                            Effect.succeed({
                                ok: false as const,
                                runbookId: candidate.id,
                                reason: failureReasonOf(Cause.squash(cause)),
                            })
                        )
                    )
                    if (outcome.ok) runs.push(outcome.run)
                    else
                        failures.push({
                            runbookId: outcome.runbookId,
                            reason: outcome.reason,
                        })
                }
                return { matched: candidates.length, runs, failures }
            })
        }

        triggerSchedule(
            input: Parameters<RunbookServiceShape['triggerSchedule']>[0]
        ): ReturnType<RunbookServiceShape['triggerSchedule']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* RunbookRepository
                const runbook = yield* repository
                    .findAny(input.id)
                    .pipe(Effect.orDie)
                if (
                    runbook === null ||
                    !runbook.enabled ||
                    runbook.triggerKind !== 'schedule'
                ) {
                    return null
                }
                const scheduledFor = input.scheduledFor.toISOString()
                const already = yield* repository
                    .hasRunForSlot(runbook.id, scheduledFor)
                    .pipe(Effect.orDie)
                if (already) return null
                const run = yield* this.startRun({
                    runbook,
                    trigger: 'schedule',
                    actor: {
                        systemActor: SYSTEM_RUNBOOK_ACTOR,
                        source: 'schedule',
                    },
                    dryRun: runbook.dryRunDefault,
                    summary: buildRunSummary({
                        actionStatuses: [],
                        scheduledFor,
                    }),
                })
                return toRunView(run)
            })
        }

        approve(
            input: Parameters<RunbookServiceShape['approve']>[0]
        ): ReturnType<RunbookServiceShape['approve']> {
            return this.decide({ ...input, approve: true })
        }

        reject(
            input: Parameters<RunbookServiceShape['reject']>[0]
        ): ReturnType<RunbookServiceShape['reject']> {
            return this.decide({ ...input, approve: false })
        }

        listRuns(
            input: Parameters<RunbookServiceShape['listRuns']>[0]
        ): ReturnType<RunbookServiceShape['listRuns']> {
            return Effect.gen({ self: this }, function* () {
                const runbook = yield* this.loadForRead(
                    input.id,
                    input.requesterId
                )
                const repository = yield* RunbookRepository
                const runs = yield* repository
                    .listRuns(runbook.id, input.limit)
                    .pipe(Effect.orDie)
                const now = new Date()
                const views: RunbookRunView[] = []
                for (const run of runs) {
                    const settled = yield* this.expireRunApproval(run, now)
                    views.push(toRunView(settled))
                }
                return views
            })
        }

        getRun(
            input: Parameters<RunbookServiceShape['getRun']>[0]
        ): ReturnType<RunbookServiceShape['getRun']> {
            return Effect.gen({ self: this }, function* () {
                const runbook = yield* this.loadForRead(
                    input.id,
                    input.requesterId
                )
                const repository = yield* RunbookRepository
                const found = yield* repository
                    .findRun(input.runId)
                    .pipe(Effect.orDie)
                if (found?.runbookId !== runbook.id) {
                    return yield* new RuntimeNotFound({
                        reason: `Run '${input.runId}' not found on this runbook`,
                    })
                }
                const run = yield* this.expireRunApproval(found, new Date())
                const actions = yield* repository
                    .listActionRuns(run.id)
                    .pipe(Effect.orDie)
                const runLevelApproval = yield* repository
                    .findApprovalForRun(run.id)
                    .pipe(Effect.orDie)
                let approval = runLevelApproval
                if (approval === null) {
                    approval = yield* repository
                        .findLatestApprovalForRun(run.id)
                        .pipe(Effect.orElseSucceed(() => null))
                }
                const events = yield* repository
                    .listRunEvents(run.id)
                    .pipe(Effect.orDie)
                return {
                    run: toRunView(run),
                    actions: actions.map(toActionRunView),
                    approval:
                        approval === null ? null : toApprovalView(approval),
                    events: events.slice(-200).map(toEventView),
                }
            })
        }

        cancel(
            input: Parameters<RunbookServiceShape['cancel']>[0]
        ): ReturnType<RunbookServiceShape['cancel']> {
            return Effect.gen({ self: this }, function* () {
                const runbook = yield* this.loadForWrite(
                    input.id,
                    input.requesterId
                )
                const repository = yield* RunbookRepository
                const run = yield* repository
                    .findRun(input.runId)
                    .pipe(Effect.orDie)
                if (run?.runbookId !== runbook.id) {
                    return yield* new RuntimeNotFound({
                        reason: `Run '${input.runId}' not found on this runbook`,
                    })
                }
                const now = new Date()
                if (run.status === 'pending_approval') {
                    let approval = yield* repository
                        .findApprovalForRun(run.id)
                        .pipe(Effect.orDie)
                    if (approval === null) {
                        approval = yield* repository
                            .findPendingActionApprovalForRun(run.id)
                            .pipe(Effect.orElseSucceed(() => null))
                    }
                    if (approval !== null && approval.status === 'pending') {
                        yield* repository
                            .decideApproval(approval.id, {
                                status: 'expired',
                                decidedBy: input.requesterId,
                                decidedAt: now,
                                comment: 'the run was cancelled',
                            })
                            .pipe(Effect.orDie)
                        if (typeof approval.actionRunId === 'string') {
                            yield* repository
                                .updateActionRun(approval.actionRunId, {
                                    status: 'skipped',
                                    error: 'the run was cancelled',
                                    finishedAt: now,
                                })
                                .pipe(Effect.ignore)
                        }
                        yield* repository
                            .appendEvent({
                                runId: run.id,
                                runbookId: runbook.id,
                                kind: 'runbook.approval-expired',
                                actor: input.requesterId,
                                detail: {
                                    approvalId: approval.id,
                                    reason: 'run-cancelled',
                                },
                            })
                            .pipe(Effect.orDie)
                    }
                }
                const cancelled = yield* repository
                    .cancelRun(run.id, now)
                    .pipe(Effect.orDie)
                if (cancelled === null) {
                    return yield* new RuntimeConflict({
                        reason: `Run '${run.id}' is already '${run.status}'`,
                    })
                }
                yield* repository
                    .appendEvent({
                        runId: run.id,
                        runbookId: runbook.id,
                        kind: 'runbook.cancelled',
                        actor: input.requesterId,
                        detail: { status: 'cancelled' },
                    })
                    .pipe(Effect.orDie)
                return toRunView(cancelled)
            })
        }

        expireStaleApprovals(
            input: Parameters<RunbookServiceShape['expireStaleApprovals']>[0]
        ): ReturnType<RunbookServiceShape['expireStaleApprovals']> {
            return Effect.gen(function* () {
                const repository = yield* RunbookRepository
                const expired = yield* repository
                    .listExpiredApprovals(input.now)
                    .pipe(Effect.orDie)
                let count = 0
                for (const approval of expired) {
                    const decided = yield* repository
                        .decideApproval(approval.id, {
                            status: 'expired',
                            decidedBy: null,
                            decidedAt: input.now,
                        })
                        .pipe(Effect.orDie)
                    if (decided === null) continue
                    const cancelled = yield* repository
                        .cancelRun(approval.runId, input.now)
                        .pipe(Effect.orDie)
                    if (cancelled === null) continue
                    count += 1
                    if (typeof approval.actionRunId === 'string') {
                        yield* repository
                            .updateActionRun(approval.actionRunId, {
                                status: 'failed',
                                error: 'approval expired before the action could run',
                                finishedAt: input.now,
                            })
                            .pipe(Effect.ignore)
                        yield* repository
                            .appendEvent({
                                runId: approval.runId,
                                runbookId: approval.runbookId,
                                kind: 'runbook.action-finished',
                                actor: null,
                                detail: {
                                    actionRunId: approval.actionRunId,
                                    kind: 'approval',
                                    status: 'failed',
                                    error: 'approval expired before the action could run',
                                },
                            })
                            .pipe(Effect.ignore)
                    }
                    yield* repository
                        .appendEvent({
                            runId: approval.runId,
                            runbookId: approval.runbookId,
                            kind: 'runbook.approval-expired',
                            actor: null,
                            detail: {
                                approvalId: approval.id,
                                expiresAt: approval.expiresAt?.toISOString(),
                            },
                        })
                        .pipe(Effect.orDie)
                    yield* repository
                        .appendEvent({
                            runId: approval.runId,
                            runbookId: approval.runbookId,
                            kind: 'runbook.status-changed',
                            actor: null,
                            detail: {
                                status: 'cancelled',
                                reason: 'approval-expired',
                            },
                        })
                        .pipe(Effect.orDie)
                }
                return count
            })
        }
    }
}
