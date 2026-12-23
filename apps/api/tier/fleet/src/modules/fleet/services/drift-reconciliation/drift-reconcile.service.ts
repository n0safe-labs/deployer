import { Context, Effect } from 'effect'

import { CurrentActor } from '@n0safe-labs/effect-core'

import type {
    DriftAction,
    DriftActionOutcome,
    DriftPolicy,
    DriftPolicyMode,
    DriftRefusal,
    DriftReport,
    DriftReportDetail,
    DriftScanTrigger,
    ListDriftActionsQuery,
    ListDriftPoliciesQuery,
    ListDriftReportsQuery,
    PauseDriftPolicyInput,
    ResumeDriftPolicyInput,
    ScanDriftInput,
    SetDriftPolicyInput,
} from '@deployer/fleet-contracts/modules/drift-reconciliation/schemas'
import type {
    FleetDriftActionRow,
    FleetDriftPolicyRow,
    FleetDriftReportRow,
    NewFleetDriftActionRow,
} from '@deployer/schema/global/fleet/drift-reconciliation'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { FleetInvalid, FleetNotFound } from '../../../../core/fleet.errors'
import { NodeEventPort } from '../../../cluster/cluster.ports'

import {
    DriftReconciliationBoundsError,
    DriftReconciliationConflictError,
    DriftReconciliationRefusedError,
} from './drift-reconciliation.errors'
import {
    DriftActualStatePort,
    DriftReconcileTriggerPort,
} from './drift-reconciliation.ports'
import {
    DriftReconciliationRepository,
    type DriftDesiredDeploymentRow,
    type DriftPolicyPatch,
} from './drift-reconciliation.repository'
import {
    DEFAULT_DRIFT_COOLDOWN_SECONDS,
    DEFAULT_DRIFT_PAUSE_SECONDS,
    DEFAULT_DRIFT_POLICY_MODE,
    DRIFT_MANUAL_PATH,
    DRIFT_SCHEDULER_ACTOR_ID,
    addSeconds,
    assertDriftCooldownSeconds,
    assertDriftPauseSeconds,
    describeDriftError,
    driftScopeKeyOf,
    isPauseActive,
    mapActualStates,
    policyDecisionOf,
    reportStatusForOutcomes,
} from './drift-reconciliation.rules'
import {
    DriftReconciliationService,
    type ServiceDesiredState,
    type ServiceDriftRecord,
} from './drift-reconciliation.service'

import type { FleetDatabasePort } from '../../repositories/fleet.repository'

export type DriftSweepSummary = {
    readonly scannedScopes: number
    readonly clean: number
    readonly drifted: number
    readonly reconciled: number
    readonly partial: number
    readonly refused: number
    readonly ignored: number
}

type DriftBaseEnv =
    | DriftReconciliationRepository
    | DriftActualStatePort
    | DriftReconcileTriggerPort
    | FleetDatabasePort
type DriftOrgEnv = DriftBaseEnv
type DriftWriteEnv = DriftBaseEnv | CurrentActor

export type DriftReconcileServiceShape = {
    readonly listPolicies: (
        query: ListDriftPoliciesQuery
    ) => Effect.Effect<
        DriftPolicy[],
        StorageFailure | FleetInvalid,
        DriftOrgEnv
    >
    readonly getPolicy: (
        environment: string
    ) => Effect.Effect<DriftPolicy, StorageFailure | FleetInvalid, DriftOrgEnv>
    readonly setPolicy: (
        input: SetDriftPolicyInput
    ) => Effect.Effect<
        DriftPolicy,
        StorageFailure | FleetInvalid | DriftReconciliationConflictError,
        DriftWriteEnv
    >
    readonly pausePolicy: (
        input: PauseDriftPolicyInput
    ) => Effect.Effect<
        DriftPolicy,
        StorageFailure | FleetInvalid | DriftReconciliationConflictError,
        DriftWriteEnv
    >
    readonly resumePolicy: (
        input: ResumeDriftPolicyInput
    ) => Effect.Effect<
        DriftPolicy,
        | StorageFailure
        | FleetInvalid
        | FleetNotFound
        | DriftReconciliationConflictError,
        DriftWriteEnv
    >
    readonly scan: (
        input: ScanDriftInput
    ) => Effect.Effect<
        DriftReportDetail,
        StorageFailure | FleetInvalid | DriftReconciliationRefusedError,
        DriftWriteEnv
    >
    readonly listReports: (
        query: ListDriftReportsQuery
    ) => Effect.Effect<
        DriftReport[],
        StorageFailure | FleetInvalid,
        DriftOrgEnv
    >
    readonly getReport: (
        reportId: string
    ) => Effect.Effect<
        DriftReportDetail,
        StorageFailure | FleetInvalid | FleetNotFound,
        DriftOrgEnv
    >
    readonly listActions: (
        query: ListDriftActionsQuery
    ) => Effect.Effect<
        DriftAction[],
        StorageFailure | FleetInvalid,
        DriftOrgEnv
    >
    readonly runScheduledSweep: () => Effect.Effect<
        DriftSweepSummary,
        StorageFailure,
        DriftBaseEnv
    >
}

function iso(value: Date): string {
    return value.toISOString()
}

function isoOrNull(value: Date | null): string | null {
    return value === null ? null : value.toISOString()
}

function normalizeEnvironment(value: string): string | null {
    const trimmed = value.trim()
    return trimmed.length >= 1 && trimmed.length <= 120 ? trimmed : null
}

function refusalFromFields(input: {
    readonly refusalCode: string | null
    readonly refusalDependency: string | null
    readonly refusalManualPath: string | null
    readonly refusalReason: string | null
}): DriftRefusal | null {
    if (input.refusalCode === null) return null
    return {
        code: input.refusalCode,
        dependency: input.refusalDependency ?? 'drift-reconciliation',
        reason: input.refusalReason ?? 'The drift operation was refused.',
        manualPath: input.refusalManualPath ?? DRIFT_MANUAL_PATH,
    }
}

function policyOfRow(row: FleetDriftPolicyRow): DriftPolicy {
    return {
        id: row.id,
        persisted: true,
        organizationId: row.organizationId,
        environment: row.environment,
        environmentId: row.environmentId,
        mode: row.mode,
        cooldownSeconds: row.cooldownSeconds,
        pausedUntil: isoOrNull(row.pausedUntil),
        pauseLeaseOwner: row.pauseLeaseOwner,
        pauseReason: row.pauseReason,
        cooldownUntil: isoOrNull(row.cooldownUntil),
        rowVersion: row.rowVersion,
        createdBy: row.createdBy,
        updatedBy: row.updatedBy,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
    }
}

function defaultPolicyOf(
    organizationId: string,
    environment: string
): DriftPolicy {
    return {
        id: null,
        persisted: false,
        organizationId,
        environment,
        environmentId: null,
        mode: DEFAULT_DRIFT_POLICY_MODE,
        cooldownSeconds: DEFAULT_DRIFT_COOLDOWN_SECONDS,
        pausedUntil: null,
        pauseLeaseOwner: null,
        pauseReason: null,
        cooldownUntil: null,
        rowVersion: 0,
        createdBy: null,
        updatedBy: null,
        createdAt: null,
        updatedAt: null,
    }
}

function reportOfRow(row: FleetDriftReportRow): DriftReport {
    return {
        id: row.id,
        organizationId: row.organizationId,
        environment: row.environment,
        environmentId: row.environmentId,
        projectId: row.projectId,
        mode: row.mode,
        trigger: row.trigger,
        status: row.status,
        totalServices: row.totalServices,
        driftedCount: row.driftedCount,
        cleanCount: row.cleanCount,
        reconciledCount: row.reconciledCount,
        refusedCount: row.refusedCount,
        report: row.report,
        refusal: refusalFromFields(row),
        createdBy: row.createdBy,
        createdAt: iso(row.createdAt),
        updatedAt: iso(row.updatedAt),
    }
}

function actionOfRow(row: FleetDriftActionRow): DriftAction {
    return {
        id: row.id,
        organizationId: row.organizationId,
        reportId: row.reportId,
        environment: row.environment,
        serviceId: row.serviceId,
        projectId: row.projectId,
        expectedDeploymentId: row.expectedDeploymentId,
        expectedImageRef: row.expectedImageRef,
        actualDeploymentId: row.actualDeploymentId,
        actualImageRef: row.actualImageRef,
        driftType: row.driftType,
        severity: row.severity,
        outcome: row.outcome,
        triggeredDeploymentId: row.triggeredDeploymentId,
        refusal: refusalFromFields(row),
        detail: row.detail,
        createdBy: row.createdBy,
        createdAt: iso(row.createdAt),
    }
}

type ScanScopeInput = {
    readonly organizationId: string
    readonly environment: string
    readonly projectId: string | null | undefined
    readonly trigger: DriftScanTrigger
    readonly actorId: string
}

type PlannedAction = {
    readonly record: ServiceDriftRecord
    readonly desired: DriftDesiredDeploymentRow | undefined
    readonly outcome: DriftActionOutcome
    readonly detail: string
    readonly triggeredDeploymentId: string | null
    readonly refusal: DriftRefusal | null
    readonly actualDeploymentId: string | null
    readonly actualImageRef: string | null
}

class DriftReconcileServiceImpl implements DriftReconcileServiceShape {
    constructor(private readonly now: () => Date = () => new Date()) {}

    private principal(): Effect.Effect<
        { readonly actorId: string; readonly organizationId: string },
        never,
        CurrentActor
    > {
        return Effect.gen(function* () {
            const actor = yield* CurrentActor
            return {
                actorId: actor.id,
                organizationId: currentOrganizationId(),
            }
        })
    }

    private emitEvent(
        topic: string,
        payload: Record<string, unknown>
    ): Effect.Effect<void> {
        return Effect.gen(function* () {
            const option = yield* Effect.serviceOption(NodeEventPort)
            if (option._tag === 'None') return
            yield* option.value
                .enqueue({ topic, payload })
                .pipe(
                    Effect.catch((error) =>
                        Effect.logWarning(
                            `Drift audit event '${topic}' could not be enqueued: ${describeDriftError(error)}`
                        )
                    )
                )
        })
    }

    listPolicies(
        query: ListDriftPoliciesQuery
    ): ReturnType<DriftReconcileServiceShape['listPolicies']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const repository = yield* DriftReconciliationRepository
            const rows = yield* repository.listPolicies({
                organizationId,
                limit: query.limit ?? 50,
            })
            return rows.map(policyOfRow)
        })
    }

    getPolicy(
        environmentInput: string
    ): ReturnType<DriftReconcileServiceShape['getPolicy']> {
        return Effect.gen(function* () {
            const environment = normalizeEnvironment(environmentInput)
            if (environment === null) {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: 'Environment must be between 1 and 120 characters.',
                    })
                )
            }
            const organizationId = currentOrganizationId()
            const repository = yield* DriftReconciliationRepository
            const row = yield* repository.findPolicy(
                organizationId,
                environment
            )
            return row === null
                ? defaultPolicyOf(organizationId, environment)
                : policyOfRow(row)
        })
    }

    setPolicy(
        input: SetDriftPolicyInput
    ): ReturnType<DriftReconcileServiceShape['setPolicy']> {
        return Effect.gen({ self: this }, function* () {
            const { actorId, organizationId } = yield* this.principal()
            const environment = normalizeEnvironment(input.environment)
            if (environment === null) {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: 'Environment must be between 1 and 120 characters.',
                    })
                )
            }
            if (input.cooldownSeconds !== undefined) {
                try {
                    assertDriftCooldownSeconds(input.cooldownSeconds)
                } catch (error) {
                    if (!(error instanceof DriftReconciliationBoundsError)) {
                        throw error
                    }
                    return yield* Effect.fail(
                        new FleetInvalid({ reason: error.reason })
                    )
                }
            }
            const repository = yield* DriftReconciliationRepository
            const now = this.now()
            const existing = yield* repository.findPolicy(
                organizationId,
                environment
            )
            if (existing === null) {
                if (input.rowVersion !== undefined && input.rowVersion !== 0) {
                    return yield* Effect.fail(
                        new DriftReconciliationConflictError({
                            code: 'policy_row_version_conflict',
                            reason: 'No drift policy exists at that row version; reload and retry.',
                            policyId: null,
                        })
                    )
                }
                const row = yield* repository.insertPolicy({
                    organizationId,
                    environment,
                    environmentId: input.environmentId ?? null,
                    scopeKey: driftScopeKeyOf(organizationId, environment),
                    mode: input.mode,
                    cooldownSeconds:
                        input.cooldownSeconds ?? DEFAULT_DRIFT_COOLDOWN_SECONDS,
                    rowVersion: 1,
                    createdBy: actorId,
                    updatedBy: actorId,
                    createdAt: now,
                    updatedAt: now,
                })
                yield* this.emitEvent('fleet.drift.policy.updated', {
                    policyId: row.id,
                    organizationId,
                    environment,
                    mode: row.mode,
                    cooldownSeconds: row.cooldownSeconds,
                    actorId,
                })
                return policyOfRow(row)
            }
            if (
                input.rowVersion !== undefined &&
                input.rowVersion !== existing.rowVersion
            ) {
                return yield* Effect.fail(
                    new DriftReconciliationConflictError({
                        code: 'policy_row_version_conflict',
                        reason: `The drift policy changed concurrently (expected row version ${String(input.rowVersion)}, persisted ${String(existing.rowVersion)}); reload and retry.`,
                        policyId: existing.id,
                    })
                )
            }
            const patch: DriftPolicyPatch = {
                mode: input.mode,
                ...(input.cooldownSeconds === undefined
                    ? {}
                    : { cooldownSeconds: input.cooldownSeconds }),
                ...(input.environmentId === undefined
                    ? {}
                    : { environmentId: input.environmentId }),
                updatedBy: actorId,
                updatedAt: now,
            }
            const updated = yield* repository.updatePolicy({
                organizationId,
                environment,
                expectedRowVersion: input.rowVersion ?? existing.rowVersion,
                patch,
            })
            if (updated === null) {
                return yield* Effect.fail(
                    new DriftReconciliationConflictError({
                        code: 'policy_row_version_conflict',
                        reason: 'The drift policy changed concurrently; reload and retry.',
                        policyId: existing.id,
                    })
                )
            }
            yield* this.emitEvent('fleet.drift.policy.updated', {
                policyId: updated.id,
                organizationId,
                environment,
                mode: updated.mode,
                cooldownSeconds: updated.cooldownSeconds,
                actorId,
            })
            return policyOfRow(updated)
        })
    }

    pausePolicy(
        input: PauseDriftPolicyInput
    ): ReturnType<DriftReconcileServiceShape['pausePolicy']> {
        return Effect.gen({ self: this }, function* () {
            const { actorId, organizationId } = yield* this.principal()
            const environment = normalizeEnvironment(input.environment)
            if (environment === null) {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: 'Environment must be between 1 and 120 characters.',
                    })
                )
            }
            const durationSeconds =
                input.durationSeconds ?? DEFAULT_DRIFT_PAUSE_SECONDS
            try {
                assertDriftPauseSeconds(durationSeconds)
            } catch (error) {
                if (!(error instanceof DriftReconciliationBoundsError)) {
                    throw error
                }
                return yield* Effect.fail(
                    new FleetInvalid({ reason: error.reason })
                )
            }
            const reason = input.reason?.trim()
            if (reason !== undefined && reason.length > 500) {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: 'Pause reason must be at most 500 characters.',
                    })
                )
            }
            const repository = yield* DriftReconciliationRepository
            const now = this.now()
            const pausedUntil = addSeconds(now, durationSeconds)
            const existing = yield* repository.findPolicy(
                organizationId,
                environment
            )
            if (existing === null) {
                if (input.rowVersion !== undefined && input.rowVersion !== 0) {
                    return yield* Effect.fail(
                        new DriftReconciliationConflictError({
                            code: 'policy_row_version_conflict',
                            reason: 'No drift policy exists at that row version; reload and retry.',
                            policyId: null,
                        })
                    )
                }
                const row = yield* repository.insertPolicy({
                    organizationId,
                    environment,
                    scopeKey: driftScopeKeyOf(organizationId, environment),
                    mode: DEFAULT_DRIFT_POLICY_MODE,
                    cooldownSeconds: DEFAULT_DRIFT_COOLDOWN_SECONDS,
                    pausedUntil,
                    pauseLeaseOwner: actorId,
                    pauseReason:
                        reason === undefined || reason === '' ? null : reason,
                    rowVersion: 1,
                    createdBy: actorId,
                    updatedBy: actorId,
                    createdAt: now,
                    updatedAt: now,
                })
                yield* this.emitEvent('fleet.drift.policy.paused', {
                    policyId: row.id,
                    organizationId,
                    environment,
                    pausedUntil: pausedUntil.toISOString(),
                    pauseLeaseOwner: actorId,
                    actorId,
                })
                return policyOfRow(row)
            }
            if (
                input.rowVersion !== undefined &&
                input.rowVersion !== existing.rowVersion
            ) {
                return yield* Effect.fail(
                    new DriftReconciliationConflictError({
                        code: 'policy_row_version_conflict',
                        reason: 'The drift policy changed concurrently; reload and retry.',
                        policyId: existing.id,
                    })
                )
            }
            if (
                isPauseActive(existing.pausedUntil, now) &&
                existing.pauseLeaseOwner !== null &&
                existing.pauseLeaseOwner !== actorId
            ) {
                return yield* Effect.fail(
                    new DriftReconciliationConflictError({
                        code: 'pause_lease_held',
                        reason: `The drift policy pause lease is held by '${existing.pauseLeaseOwner}' until ${existing.pausedUntil?.toISOString() ?? 'unknown'}.`,
                        policyId: existing.id,
                    })
                )
            }
            const updated = yield* repository.updatePolicy({
                organizationId,
                environment,
                expectedRowVersion: input.rowVersion ?? existing.rowVersion,
                patch: {
                    pausedUntil,
                    pauseLeaseOwner: actorId,
                    pauseReason:
                        reason === undefined
                            ? existing.pauseReason
                            : reason === ''
                              ? null
                              : reason,
                    updatedBy: actorId,
                    updatedAt: now,
                },
            })
            if (updated === null) {
                return yield* Effect.fail(
                    new DriftReconciliationConflictError({
                        code: 'policy_row_version_conflict',
                        reason: 'The drift policy changed concurrently; reload and retry.',
                        policyId: existing.id,
                    })
                )
            }
            yield* this.emitEvent('fleet.drift.policy.paused', {
                policyId: updated.id,
                organizationId,
                environment,
                pausedUntil: pausedUntil.toISOString(),
                pauseLeaseOwner: actorId,
                actorId,
            })
            return policyOfRow(updated)
        })
    }

    resumePolicy(
        input: ResumeDriftPolicyInput
    ): ReturnType<DriftReconcileServiceShape['resumePolicy']> {
        return Effect.gen({ self: this }, function* () {
            const { actorId, organizationId } = yield* this.principal()
            const environment = normalizeEnvironment(input.environment)
            if (environment === null) {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: 'Environment must be between 1 and 120 characters.',
                    })
                )
            }
            const repository = yield* DriftReconciliationRepository
            const now = this.now()
            const existing = yield* repository.findPolicy(
                organizationId,
                environment
            )
            if (existing === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'No drift policy exists for that environment.',
                    })
                )
            }
            if (
                input.rowVersion !== undefined &&
                input.rowVersion !== existing.rowVersion
            ) {
                return yield* Effect.fail(
                    new DriftReconciliationConflictError({
                        code: 'policy_row_version_conflict',
                        reason: 'The drift policy changed concurrently; reload and retry.',
                        policyId: existing.id,
                    })
                )
            }
            if (
                isPauseActive(existing.pausedUntil, now) &&
                existing.pauseLeaseOwner !== null &&
                existing.pauseLeaseOwner !== actorId
            ) {
                return yield* Effect.fail(
                    new DriftReconciliationConflictError({
                        code: 'pause_lease_held',
                        reason: `The drift policy pause lease is held by '${existing.pauseLeaseOwner}' until ${existing.pausedUntil?.toISOString() ?? 'unknown'}.`,
                        policyId: existing.id,
                    })
                )
            }
            const updated = yield* repository.updatePolicy({
                organizationId,
                environment,
                expectedRowVersion: input.rowVersion ?? existing.rowVersion,
                patch: {
                    pausedUntil: null,
                    pauseLeaseOwner: null,
                    pauseReason: null,
                    updatedBy: actorId,
                    updatedAt: now,
                },
            })
            if (updated === null) {
                return yield* Effect.fail(
                    new DriftReconciliationConflictError({
                        code: 'policy_row_version_conflict',
                        reason: 'The drift policy changed concurrently; reload and retry.',
                        policyId: existing.id,
                    })
                )
            }
            yield* this.emitEvent('fleet.drift.policy.resumed', {
                policyId: updated.id,
                organizationId,
                environment,
                actorId,
            })
            return policyOfRow(updated)
        })
    }

    private scanScope(input: ScanScopeInput): Effect.Effect<
        {
            readonly report: FleetDriftReportRow
            readonly actions: FleetDriftActionRow[]
        },
        StorageFailure,
        DriftBaseEnv
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* DriftReconciliationRepository
            const actualPort = yield* DriftActualStatePort
            const triggerPort = yield* DriftReconcileTriggerPort
            const now = this.now()
            const { organizationId, environment } = input
            const desiredRows = yield* repository.listDesiredDeployments({
                organizationId,
                environment,
                projectId: input.projectId,
            })
            const desiredStates: ServiceDesiredState[] = desiredRows.map(
                (row) => ({
                    serviceId: row.serviceId,
                    expectedDeploymentId: row.deploymentId,
                    expectedImageRef: row.expectedImageRef,
                })
            )
            const desiredByService = new Map(
                desiredRows.map((row) => [row.serviceId, row])
            )
            const policyRow = yield* repository.findPolicy(
                organizationId,
                environment
            )
            const mode: DriftPolicyMode =
                policyRow?.mode ?? DEFAULT_DRIFT_POLICY_MODE
            const cooldownSeconds =
                policyRow?.cooldownSeconds ?? DEFAULT_DRIFT_COOLDOWN_SECONDS
            const environmentId =
                desiredRows.find((row) => row.environmentId !== null)
                    ?.environmentId ??
                policyRow?.environmentId ??
                null
            const baseReport = {
                organizationId,
                environment,
                environmentId,
                projectId: input.projectId ?? null,
                scopeKey: driftScopeKeyOf(organizationId, environment),
                mode,
                trigger: input.trigger,
                createdBy: input.actorId,
                createdAt: now,
                updatedAt: now,
            } as const

            const actualResult = yield* Effect.result(
                actualPort.readActualState({
                    organizationId,
                    environment,
                    serviceIds: desiredStates.map((state) => state.serviceId),
                })
            )
            if (actualResult._tag === 'Failure') {
                const failure = actualResult.failure
                const reportValue = {
                    scannedAt: now.toISOString(),
                    status: 'refused',
                    desiredServiceCount: desiredRows.length,
                    refusal: {
                        code: failure.code,
                        dependency: failure.dependency,
                        reason: failure.reason,
                        manualPath: failure.manualPath,
                    },
                }
                const row = yield* repository.insertReport({
                    ...baseReport,
                    status: 'refused',
                    totalServices: desiredRows.length,
                    driftedCount: 0,
                    cleanCount: 0,
                    reconciledCount: 0,
                    refusedCount: 0,
                    report: reportValue,
                    refusalCode: failure.code,
                    refusalDependency: failure.dependency,
                    refusalManualPath: failure.manualPath,
                    refusalReason: failure.reason,
                })
                yield* this.emitEvent('fleet.drift.scan.completed', {
                    reportId: row.id,
                    organizationId,
                    environment,
                    trigger: input.trigger,
                    status: row.status,
                    totalServices: row.totalServices,
                    driftedCount: row.driftedCount,
                    refusedCount: row.refusedCount,
                    refusalCode: row.refusalCode,
                    refusalDependency: row.refusalDependency,
                    actorId: input.actorId,
                })
                return { report: row, actions: [] }
            }

            const { actualStates, selected } = mapActualStates(
                actualResult.success.observations,
                desiredStates,
                environment
            )
            const pureReport = new DriftReconciliationService().reconcile(
                desiredStates,
                actualStates
            )
            const driftedRecords = pureReport.driftedServices
            const initialStatus: DriftReport['status'] =
                !pureReport.driftDetected
                    ? 'clean'
                    : mode === 'ignore'
                      ? 'ignored'
                      : 'drifted'
            const reportRow = yield* repository.insertReport({
                ...baseReport,
                status: initialStatus,
                totalServices: pureReport.totalServices,
                driftedCount: driftedRecords.length,
                cleanCount: pureReport.cleanServices.length,
                reconciledCount: 0,
                refusedCount: 0,
                report: { ...pureReport },
            })

            if (!pureReport.driftDetected) {
                yield* this.emitEvent('fleet.drift.scan.completed', {
                    reportId: reportRow.id,
                    organizationId,
                    environment,
                    trigger: input.trigger,
                    status: reportRow.status,
                    totalServices: reportRow.totalServices,
                    driftedCount: reportRow.driftedCount,
                    cleanCount: reportRow.cleanCount,
                    reconciledCount: 0,
                    refusedCount: 0,
                    actorId: input.actorId,
                })
                return { report: reportRow, actions: [] }
            }

            let decision = policyDecisionOf({
                mode,
                pausedUntil: policyRow?.pausedUntil ?? null,
                cooldownUntil: policyRow?.cooldownUntil ?? null,
                now,
            })
            if (decision === 'reconcile') {
                if (policyRow === null) {
                    decision = 'alert'
                } else {
                    const claimed = yield* repository.claimReconcile({
                        organizationId,
                        environment,
                        expectedRowVersion: policyRow.rowVersion,
                        cooldownUntil: addSeconds(now, cooldownSeconds),
                        actorId: input.actorId,
                        now,
                    })
                    if (claimed === null) {
                        const fresh = yield* repository.findPolicy(
                            organizationId,
                            environment
                        )
                        if (fresh === null) {
                            decision = 'alert'
                        } else {
                            const freshDecision = policyDecisionOf({
                                mode: fresh.mode,
                                pausedUntil: fresh.pausedUntil,
                                cooldownUntil: fresh.cooldownUntil,
                                now,
                            })
                            decision =
                                freshDecision === 'reconcile'
                                    ? 'skipped_cooldown'
                                    : freshDecision
                        }
                    }
                }
            }

            const planned: PlannedAction[] = []
            for (const record of driftedRecords) {
                const desired = desiredByService.get(record.serviceId)
                const observation = selected.get(record.serviceId)
                let outcome: DriftActionOutcome
                let detail: string
                let triggeredDeploymentId: string | null = null
                let refusal: DriftRefusal | null = null
                if (decision === 'alert') {
                    outcome = 'alerted'
                    detail = `Drift detected (${record.driftType}, ${record.severity}); policy mode alert does not auto-reconcile.`
                } else if (decision === 'ignored') {
                    outcome = 'ignored'
                    detail = `Drift detected (${record.driftType}, ${record.severity}); policy mode ignore suppresses reconcile.`
                } else if (decision === 'skipped_paused') {
                    outcome = 'skipped_paused'
                    detail = `Drift detected (${record.driftType}, ${record.severity}); auto-reconcile is paused${
                        policyRow?.pausedUntil === null ||
                        policyRow?.pausedUntil === undefined
                            ? ''
                            : ` until ${policyRow.pausedUntil.toISOString()}`
                    }.`
                } else if (decision === 'skipped_cooldown') {
                    outcome = 'skipped_cooldown'
                    detail = `Drift detected (${record.driftType}, ${record.severity}); reconcile cooldown is active${
                        policyRow?.cooldownUntil === null ||
                        policyRow?.cooldownUntil === undefined
                            ? ''
                            : ` until ${policyRow.cooldownUntil.toISOString()}`
                    }.`
                } else {
                    const triggered = yield* Effect.result(
                        triggerPort.trigger({
                            organizationId,
                            environment,
                            environmentId: desired?.environmentId ?? null,
                            serviceId: record.serviceId,
                            expectedDeploymentId:
                                desired?.deploymentId ?? record.serviceId,
                            expectedImageRef: desired?.expectedImageRef ?? '',
                            deliveryId: `drift-${reportRow.id}-${record.serviceId}`,
                        })
                    )
                    if (triggered._tag === 'Success') {
                        outcome = 'triggered'
                        triggeredDeploymentId = triggered.success.deploymentId
                        detail = `Reconcile redeploy queued: deployment ${triggered.success.deploymentId} (${triggered.success.status}).`
                    } else {
                        outcome = 'refused'
                        const failure = triggered.failure
                        refusal = {
                            code: failure.code,
                            dependency: failure.dependency,
                            reason: failure.reason,
                            manualPath: failure.manualPath,
                        }
                        detail = `Reconcile refused: ${failure.code} [${failure.dependency}] ${failure.reason}`
                    }
                }
                planned.push({
                    record,
                    desired,
                    outcome,
                    detail: detail.slice(0, 2000),
                    triggeredDeploymentId,
                    refusal,
                    actualDeploymentId: observation?.deploymentId ?? null,
                    actualImageRef: observation?.imageRef ?? null,
                })
            }

            const actionsInput: NewFleetDriftActionRow[] = planned.map(
                (action) => ({
                    organizationId,
                    reportId: reportRow.id,
                    environment,
                    serviceId: action.record.serviceId,
                    projectId: action.desired?.projectId ?? null,
                    expectedDeploymentId: action.desired?.deploymentId ?? null,
                    expectedImageRef: action.desired?.expectedImageRef ?? null,
                    actualDeploymentId: action.actualDeploymentId,
                    actualImageRef: action.actualImageRef,
                    driftType: action.record.driftType,
                    severity:
                        action.record.severity === 'major' ? 'major' : 'minor',
                    outcome: action.outcome,
                    triggeredDeploymentId: action.triggeredDeploymentId,
                    refusalCode: action.refusal?.code ?? null,
                    refusalDependency: action.refusal?.dependency ?? null,
                    refusalManualPath: action.refusal?.manualPath ?? null,
                    refusalReason: action.refusal?.reason ?? null,
                    detail: action.detail,
                    createdBy: input.actorId,
                    createdAt: now,
                })
            )
            const insertedActions =
                yield* repository.insertActions(actionsInput)
            const triggeredCount = planned.filter(
                (action) => action.outcome === 'triggered'
            ).length
            const refusedCount = planned.filter(
                (action) => action.outcome === 'refused'
            ).length
            const firstRefusal =
                planned.find((action) => action.refusal !== null)?.refusal ??
                null
            const finalStatus = reportStatusForOutcomes({
                driftDetected: true,
                mode,
                triggeredCount,
                refusedCount,
            })
            const updatedRow = yield* repository.updateReport({
                organizationId,
                id: reportRow.id,
                patch: {
                    status: finalStatus,
                    reconciledCount: triggeredCount,
                    refusedCount,
                    refusalCode: firstRefusal?.code ?? null,
                    refusalDependency: firstRefusal?.dependency ?? null,
                    refusalManualPath: firstRefusal?.manualPath ?? null,
                    refusalReason: firstRefusal?.reason ?? null,
                    updatedAt: now,
                },
            })
            const report = updatedRow ?? reportRow
            yield* this.emitEvent('fleet.drift.scan.completed', {
                reportId: report.id,
                organizationId,
                environment,
                trigger: input.trigger,
                mode,
                status: report.status,
                totalServices: report.totalServices,
                driftedCount: report.driftedCount,
                cleanCount: report.cleanCount,
                reconciledCount: report.reconciledCount,
                refusedCount: report.refusedCount,
                refusalCode: report.refusalCode,
                refusalDependency: report.refusalDependency,
                actorId: input.actorId,
            })
            return { report, actions: insertedActions }
        })
    }

    scan(
        input: ScanDriftInput
    ): ReturnType<DriftReconcileServiceShape['scan']> {
        return Effect.gen({ self: this }, function* () {
            const { actorId, organizationId } = yield* this.principal()
            const environment = normalizeEnvironment(input.environment)
            if (environment === null) {
                return yield* Effect.fail(
                    new FleetInvalid({
                        reason: 'Environment must be between 1 and 120 characters.',
                    })
                )
            }
            const result = yield* this.scanScope({
                organizationId,
                environment,
                projectId: input.projectId ?? null,
                trigger: 'manual',
                actorId,
            })
            const report = result.report
            if (report.status === 'refused' || report.status === 'partial') {
                const refusedAction = result.actions.find(
                    (action) => action.outcome === 'refused'
                )
                const refusal =
                    refusalFromFields(report) ??
                    (refusedAction === undefined
                        ? null
                        : refusalFromFields(refusedAction))
                return yield* Effect.fail(
                    new DriftReconciliationRefusedError({
                        code: refusal?.code ?? 'drift_reconcile_refused',
                        dependency:
                            refusal?.dependency ?? 'drift-reconciliation',
                        reason:
                            refusal?.reason ??
                            'Drift reconciliation was refused.',
                        manualPath: refusal?.manualPath ?? DRIFT_MANUAL_PATH,
                        reportId: report.id,
                        actionId: refusedAction?.id ?? null,
                    })
                )
            }
            return {
                ...reportOfRow(report),
                actions: result.actions.map(actionOfRow),
            }
        })
    }

    listReports(
        query: ListDriftReportsQuery
    ): ReturnType<DriftReconcileServiceShape['listReports']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            let environment: string | undefined
            if (query.environment !== undefined) {
                const normalized = normalizeEnvironment(query.environment)
                if (normalized === null) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: 'Environment must be between 1 and 120 characters.',
                        })
                    )
                }
                environment = normalized
            }
            const repository = yield* DriftReconciliationRepository
            const rows = yield* repository.listReports({
                organizationId,
                environment,
                status: query.status,
                limit: query.limit ?? 50,
            })
            return rows.map(reportOfRow)
        })
    }

    getReport(
        reportId: string
    ): ReturnType<DriftReconcileServiceShape['getReport']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            const repository = yield* DriftReconciliationRepository
            const row = yield* repository.findReport(organizationId, reportId)
            if (row === null) {
                return yield* Effect.fail(
                    new FleetNotFound({
                        reason: 'That drift report does not exist.',
                    })
                )
            }
            const actions = yield* repository.listActions({
                organizationId,
                reportId,
                limit: 500,
            })
            return {
                ...reportOfRow(row),
                actions: actions.map(actionOfRow),
            }
        })
    }

    listActions(
        query: ListDriftActionsQuery
    ): ReturnType<DriftReconcileServiceShape['listActions']> {
        return Effect.gen(function* () {
            const organizationId = currentOrganizationId()
            let environment: string | undefined
            if (query.environment !== undefined) {
                const normalized = normalizeEnvironment(query.environment)
                if (normalized === null) {
                    return yield* Effect.fail(
                        new FleetInvalid({
                            reason: 'Environment must be between 1 and 120 characters.',
                        })
                    )
                }
                environment = normalized
            }
            const repository = yield* DriftReconciliationRepository
            const rows = yield* repository.listActions({
                organizationId,
                reportId: query.reportId,
                environment,
                serviceId: query.serviceId,
                outcome: query.outcome,
                limit: query.limit ?? 50,
            })
            return rows.map(actionOfRow)
        })
    }

    runScheduledSweep(): ReturnType<
        DriftReconcileServiceShape['runScheduledSweep']
    > {
        return Effect.gen({ self: this }, function* () {
            const repository = yield* DriftReconciliationRepository
            const scopes = yield* repository.listDesiredScopes()
            let clean = 0
            let drifted = 0
            let reconciled = 0
            let partial = 0
            let refused = 0
            let ignored = 0
            for (const scope of scopes) {
                const result = yield* this.scanScope({
                    organizationId: scope.organizationId,
                    environment: scope.environment,
                    projectId: null,
                    trigger: 'scheduled',
                    actorId: DRIFT_SCHEDULER_ACTOR_ID,
                })
                switch (result.report.status) {
                    case 'clean':
                        clean += 1
                        break
                    case 'reconciled':
                        reconciled += 1
                        break
                    case 'partial':
                        partial += 1
                        break
                    case 'refused':
                        refused += 1
                        break
                    case 'ignored':
                        ignored += 1
                        break
                    default:
                        drifted += 1
                }
            }
            return {
                scannedScopes: scopes.length,
                clean,
                drifted,
                reconciled,
                partial,
                refused,
                ignored,
            }
        })
    }
}

/** Per-environment drift policy, report, action ledger and scheduled sweep. */
export class DriftReconcileService extends Context.Service<
    DriftReconcileService,
    DriftReconcileServiceShape
>()('fleet/DriftReconcileService') {
    static readonly live = DriftReconcileServiceImpl
}
