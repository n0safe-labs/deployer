import { Effect } from 'effect'

import type {
    FleetDriftActionRow,
    FleetDriftPolicyRow,
    FleetDriftReportRow,
    NewFleetDriftActionRow,
    NewFleetDriftPolicyRow,
    NewFleetDriftReportRow,
} from '@deployer/schema/global/fleet/drift-reconciliation'

import { DriftReconciliationConflictError } from './drift-reconciliation.errors'
import type {
    DriftActualStateInput,
    DriftActualStatePortShape,
    DriftActualStateRead,
    DriftReconcileTriggerInput,
    DriftReconcileTriggerPortShape,
    DriftReconcileTriggerResult,
} from './drift-reconciliation.ports'
import type {
    DriftActionListFilter,
    DriftDesiredDeploymentRow,
    DriftDesiredScope,
    DriftPolicyListFilter,
    DriftPolicyUpdateInput,
    DriftReconcileClaimInput,
    DriftReconciliationRepositoryShape,
    DriftReportListFilter,
    DriftReportUpdateInput,
} from './drift-reconciliation.repository'
import type { DriftObservedWorkload } from './drift-reconciliation.rules'

let sequence = 0

export function nextFakeUuid(): string {
    sequence += 1
    return `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`
}

/** In-memory drift repository: enforces organization filters and optimistic versions. */
export class InMemoryDriftReconciliationRepository implements DriftReconciliationRepositoryShape {
    readonly policies = new Map<string, FleetDriftPolicyRow>()
    readonly reports = new Map<string, FleetDriftReportRow>()
    readonly actions: FleetDriftActionRow[] = []
    desired: DriftDesiredDeploymentRow[] = []

    private policyKey(organizationId: string, environment: string): string {
        return `${organizationId}|${environment}`
    }

    findPolicy(
        organizationId: string,
        environment: string
    ): ReturnType<DriftReconciliationRepositoryShape['findPolicy']> {
        return Effect.succeed(
            this.policies.get(this.policyKey(organizationId, environment)) ??
                null
        )
    }

    listPolicies(
        filter: DriftPolicyListFilter
    ): ReturnType<DriftReconciliationRepositoryShape['listPolicies']> {
        return Effect.succeed(
            [...this.policies.values()]
                .filter((row) => row.organizationId === filter.organizationId)
                .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
                .slice(0, filter.limit)
        )
    }

    insertPolicy(
        values: NewFleetDriftPolicyRow
    ): ReturnType<DriftReconciliationRepositoryShape['insertPolicy']> {
        const key = this.policyKey(values.organizationId, values.environment)
        if (this.policies.has(key)) {
            return Effect.fail(
                new DriftReconciliationConflictError({
                    code: 'policy_already_exists',
                    reason: 'A drift policy already exists for this environment; reload and retry.',
                    policyId: null,
                })
            )
        }
        const now = new Date()
        const row: FleetDriftPolicyRow = {
            id: values.id ?? nextFakeUuid(),
            organizationId: values.organizationId,
            environment: values.environment,
            environmentId: values.environmentId ?? null,
            scopeKey: values.scopeKey,
            mode: values.mode ?? 'alert',
            cooldownSeconds: values.cooldownSeconds ?? 300,
            pausedUntil: values.pausedUntil ?? null,
            pauseLeaseOwner: values.pauseLeaseOwner ?? null,
            pauseReason: values.pauseReason ?? null,
            cooldownUntil: values.cooldownUntil ?? null,
            rowVersion: values.rowVersion ?? 1,
            createdBy: values.createdBy,
            updatedBy: values.updatedBy,
            createdAt: values.createdAt ?? now,
            updatedAt: values.updatedAt ?? now,
        }
        this.policies.set(key, row)
        return Effect.succeed(row)
    }

    updatePolicy(
        input: DriftPolicyUpdateInput
    ): ReturnType<DriftReconciliationRepositoryShape['updatePolicy']> {
        const key = this.policyKey(input.organizationId, input.environment)
        const row = this.policies.get(key)
        if (row === undefined || row.rowVersion !== input.expectedRowVersion) {
            return Effect.succeed(null)
        }
        const patch = input.patch
        const updated: FleetDriftPolicyRow = {
            ...row,
            mode: patch.mode ?? row.mode,
            cooldownSeconds: patch.cooldownSeconds ?? row.cooldownSeconds,
            environmentId:
                patch.environmentId === undefined
                    ? row.environmentId
                    : patch.environmentId,
            pausedUntil:
                patch.pausedUntil === undefined
                    ? row.pausedUntil
                    : patch.pausedUntil,
            pauseLeaseOwner:
                patch.pauseLeaseOwner === undefined
                    ? row.pauseLeaseOwner
                    : patch.pauseLeaseOwner,
            pauseReason:
                patch.pauseReason === undefined
                    ? row.pauseReason
                    : patch.pauseReason,
            cooldownUntil:
                patch.cooldownUntil === undefined
                    ? row.cooldownUntil
                    : patch.cooldownUntil,
            updatedBy: patch.updatedBy,
            updatedAt: patch.updatedAt,
            rowVersion: input.expectedRowVersion + 1,
        }
        this.policies.set(key, updated)
        return Effect.succeed(updated)
    }

    claimReconcile(
        input: DriftReconcileClaimInput
    ): ReturnType<DriftReconciliationRepositoryShape['claimReconcile']> {
        const key = this.policyKey(input.organizationId, input.environment)
        const row = this.policies.get(key)
        if (row === undefined) return Effect.succeed(null)
        if (row.rowVersion !== input.expectedRowVersion)
            return Effect.succeed(null)
        if (row.mode !== 'reconcile') return Effect.succeed(null)
        if (
            row.pausedUntil !== null &&
            row.pausedUntil.getTime() > input.now.getTime()
        ) {
            return Effect.succeed(null)
        }
        if (
            row.cooldownUntil !== null &&
            row.cooldownUntil.getTime() > input.now.getTime()
        ) {
            return Effect.succeed(null)
        }
        const claimed: FleetDriftPolicyRow = {
            ...row,
            cooldownUntil: input.cooldownUntil,
            updatedBy: input.actorId,
            updatedAt: input.now,
            rowVersion: input.expectedRowVersion + 1,
        }
        this.policies.set(key, claimed)
        return Effect.succeed(claimed)
    }

    listDesiredDeployments(input: {
        readonly organizationId: string
        readonly environment: string
        readonly projectId?: string | null | undefined
    }): ReturnType<
        DriftReconciliationRepositoryShape['listDesiredDeployments']
    > {
        const rows = [...this.desired]
            .filter(
                (row) =>
                    row.organizationId === input.organizationId &&
                    row.environment === input.environment &&
                    (input.projectId === undefined ||
                        input.projectId === null ||
                        input.projectId === '' ||
                        row.projectId === input.projectId)
            )
            .sort(
                (a, b) =>
                    b.deploymentCreatedAt.getTime() -
                    a.deploymentCreatedAt.getTime()
            )
        const seen = new Set<string>()
        const latest: DriftDesiredDeploymentRow[] = []
        for (const row of rows) {
            if (seen.has(row.serviceId)) continue
            seen.add(row.serviceId)
            latest.push(row)
        }
        return Effect.succeed(latest)
    }

    listDesiredScopes(): ReturnType<
        DriftReconciliationRepositoryShape['listDesiredScopes']
    > {
        const scopes = new Map<string, DriftDesiredScope>()
        for (const row of this.desired) {
            const key = this.policyKey(row.organizationId, row.environment)
            if (!scopes.has(key)) {
                scopes.set(key, {
                    organizationId: row.organizationId,
                    environment: row.environment,
                })
            }
        }
        return Effect.succeed(
            [...scopes.values()].sort((a, b) =>
                a.organizationId === b.organizationId
                    ? a.environment.localeCompare(b.environment)
                    : a.organizationId.localeCompare(b.organizationId)
            )
        )
    }

    insertReport(
        values: NewFleetDriftReportRow
    ): ReturnType<DriftReconciliationRepositoryShape['insertReport']> {
        const now = new Date()
        const row: FleetDriftReportRow = {
            id: values.id ?? nextFakeUuid(),
            organizationId: values.organizationId,
            environment: values.environment,
            environmentId: values.environmentId ?? null,
            projectId: values.projectId ?? null,
            scopeKey: values.scopeKey,
            mode: values.mode,
            trigger: values.trigger,
            status: values.status,
            totalServices: values.totalServices ?? 0,
            driftedCount: values.driftedCount ?? 0,
            cleanCount: values.cleanCount ?? 0,
            reconciledCount: values.reconciledCount ?? 0,
            refusedCount: values.refusedCount ?? 0,
            report: values.report ?? {},
            refusalCode: values.refusalCode ?? null,
            refusalDependency: values.refusalDependency ?? null,
            refusalManualPath: values.refusalManualPath ?? null,
            refusalReason: values.refusalReason ?? null,
            createdBy: values.createdBy,
            createdAt: values.createdAt ?? now,
            updatedAt: values.updatedAt ?? now,
        }
        this.reports.set(row.id, row)
        return Effect.succeed(row)
    }

    updateReport(
        input: DriftReportUpdateInput
    ): ReturnType<DriftReconciliationRepositoryShape['updateReport']> {
        const row = this.reports.get(input.id)
        if (row?.organizationId !== input.organizationId) {
            return Effect.succeed(null)
        }
        const patch = input.patch
        const updated: FleetDriftReportRow = {
            ...row,
            status: patch.status ?? row.status,
            totalServices: patch.totalServices ?? row.totalServices,
            driftedCount: patch.driftedCount ?? row.driftedCount,
            cleanCount: patch.cleanCount ?? row.cleanCount,
            reconciledCount: patch.reconciledCount ?? row.reconciledCount,
            refusedCount: patch.refusedCount ?? row.refusedCount,
            report: patch.report ?? row.report,
            refusalCode:
                patch.refusalCode === undefined
                    ? row.refusalCode
                    : patch.refusalCode,
            refusalDependency:
                patch.refusalDependency === undefined
                    ? row.refusalDependency
                    : patch.refusalDependency,
            refusalManualPath:
                patch.refusalManualPath === undefined
                    ? row.refusalManualPath
                    : patch.refusalManualPath,
            refusalReason:
                patch.refusalReason === undefined
                    ? row.refusalReason
                    : patch.refusalReason,
            updatedAt: patch.updatedAt ?? row.updatedAt,
        }
        this.reports.set(row.id, updated)
        return Effect.succeed(updated)
    }

    findReport(
        organizationId: string,
        id: string
    ): ReturnType<DriftReconciliationRepositoryShape['findReport']> {
        const row = this.reports.get(id)
        return Effect.succeed(
            row?.organizationId === organizationId ? row : null
        )
    }

    listReports(
        filter: DriftReportListFilter
    ): ReturnType<DriftReconciliationRepositoryShape['listReports']> {
        return Effect.succeed(
            [...this.reports.values()]
                .filter(
                    (row) =>
                        row.organizationId === filter.organizationId &&
                        (filter.environment === undefined ||
                            row.environment === filter.environment) &&
                        (filter.status === undefined ||
                            row.status === filter.status)
                )
                .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
                .slice(0, filter.limit)
        )
    }

    insertActions(
        values: readonly NewFleetDriftActionRow[]
    ): ReturnType<DriftReconciliationRepositoryShape['insertActions']> {
        const now = new Date()
        const inserted = values.map((value) => {
            const row: FleetDriftActionRow = {
                id: value.id ?? nextFakeUuid(),
                organizationId: value.organizationId,
                reportId: value.reportId,
                environment: value.environment,
                serviceId: value.serviceId,
                projectId: value.projectId ?? null,
                expectedDeploymentId: value.expectedDeploymentId ?? null,
                expectedImageRef: value.expectedImageRef ?? null,
                actualDeploymentId: value.actualDeploymentId ?? null,
                actualImageRef: value.actualImageRef ?? null,
                driftType: value.driftType,
                severity: value.severity,
                outcome: value.outcome,
                triggeredDeploymentId: value.triggeredDeploymentId ?? null,
                refusalCode: value.refusalCode ?? null,
                refusalDependency: value.refusalDependency ?? null,
                refusalManualPath: value.refusalManualPath ?? null,
                refusalReason: value.refusalReason ?? null,
                detail: value.detail ?? '',
                createdBy: value.createdBy,
                createdAt: value.createdAt ?? now,
            }
            this.actions.push(row)
            return row
        })
        return Effect.succeed(inserted)
    }

    listActions(
        filter: DriftActionListFilter
    ): ReturnType<DriftReconciliationRepositoryShape['listActions']> {
        return Effect.succeed(
            this.actions
                .filter(
                    (row) =>
                        row.organizationId === filter.organizationId &&
                        (filter.reportId === undefined ||
                            row.reportId === filter.reportId) &&
                        (filter.environment === undefined ||
                            row.environment === filter.environment) &&
                        (filter.serviceId === undefined ||
                            row.serviceId === filter.serviceId) &&
                        (filter.outcome === undefined ||
                            row.outcome === filter.outcome)
                )
                .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
                .slice(0, filter.limit)
        )
    }
}

export class FakeDriftActualStatePort implements DriftActualStatePortShape {
    calls: DriftActualStateInput[] = []
    observations: DriftObservedWorkload[]
    failure: Error | null

    constructor(
        input: {
            readonly observations?: readonly DriftObservedWorkload[]
            readonly failure?: Error | null
        } = {}
    ) {
        this.observations = [...(input.observations ?? [])]
        this.failure = input.failure ?? null
    }

    readActualState(
        input: DriftActualStateInput
    ): ReturnType<DriftActualStatePortShape['readActualState']> {
        this.calls.push(input)
        if (this.failure !== null) {
            return Effect.fail(this.failure as never)
        }
        return Effect.succeed({
            observations: [...this.observations],
            containerCount: this.observations.length,
            swarmServiceCount: 0,
        } satisfies DriftActualStateRead)
    }
}

export class FakeDriftReconcileTriggerPort implements DriftReconcileTriggerPortShape {
    calls: DriftReconcileTriggerInput[] = []
    failure: Error | null

    constructor(input: { readonly failure?: Error | null } = {}) {
        this.failure = input.failure ?? null
    }

    trigger(
        input: DriftReconcileTriggerInput
    ): ReturnType<DriftReconcileTriggerPortShape['trigger']> {
        this.calls.push(input)
        if (this.failure !== null) {
            return Effect.fail(this.failure as never)
        }
        return Effect.succeed({
            deploymentId: nextFakeUuid(),
            status: 'queued',
        } satisfies DriftReconcileTriggerResult)
    }
}
