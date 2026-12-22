import { Effect } from 'effect'

import type {
    FailoverOperation,
    FleetFailoverAuditEventRow,
    FleetFailoverExecutionRow,
    FleetFailoverExecutionStepRow,
    FleetFailoverIdempotencyRow,
    FleetGameDayDrillRow,
    NewFleetFailoverAuditEventRow,
    NewFleetFailoverExecutionRow,
    NewFleetFailoverExecutionStepRow,
    NewFleetFailoverIdempotencyRow,
    NewFleetGameDayDrillRow,
} from '@deployer/schema/global/fleet/failover-execution'

import { FailoverExecutionConflictError } from './failover-execution.errors'
import {
    FailoverCapabilityRefusal,
    type FailoverFactsPortShape,
    type FailoverFactsInput,
    type FailoverSwitchPortShape,
    type FailoverSwitchResult,
} from './failover-execution.ports'

import type {
    FailoverDrillListFilter,
    FailoverExecutionListFilter,
    FailoverExecutionRepositoryShape,
    UpdateDrillInput,
    UpdateExecutionInput,
    UpdateStepInput,
} from './failover-execution.repository'
import type { FailoverSwitchAvailability } from './failover-execution.rules'
import type { FailoverFacts } from './failover-execution.rules'

let sequence = 0

function nextId(prefix: string): string {
    sequence += 1
    const suffix = String(sequence).padStart(12, '0')
    return `${prefix}-${suffix}`
}

export function availableFact<T>(
    value: T,
    source = 'fake-source'
): { readonly available: true; readonly source: string; readonly value: T } {
    return { available: true, source, value }
}

export function unavailableFact(
    dependency: string,
    reason = `${dependency} source is unavailable`
): {
    readonly available: false
    readonly source: string
    readonly dependency: string
    readonly reason: string
} {
    return {
        available: false,
        source: 'fake-source',
        dependency,
        reason,
    }
}

export function goodFacts(over: Partial<FailoverFacts> = {}): FailoverFacts {
    return {
        targetRegion: availableFact({
            region: 'us-1',
            available: true,
            ready: true,
            detail: 'Target region us-1 has an active schedulable node.',
        }),
        sourcePrimary: availableFact({
            region: 'eu-1',
            alive: true,
            leaseHeld: false,
            detail: 'Source primary is reachable; advisory lease is released.',
        }),
        quorum: availableFact({
            healthy: true,
            managerCount: 3,
            detail: 'Swarm quorum healthy with 3 managers.',
        }),
        replication: availableFact({
            lagSeconds: 12,
            dependentResourcesReady: true,
            detail: 'Replication lag 12s; dependent resources ready.',
        }),
        ...over,
    }
}

export class FakeFactsPort implements FailoverFactsPortShape {
    calls: FailoverFactsInput[] = []
    facts: FailoverFacts

    constructor(facts: FailoverFacts = goodFacts()) {
        this.facts = facts
    }

    readFacts(input: FailoverFactsInput): Effect.Effect<FailoverFacts> {
        this.calls.push(input)
        return Effect.succeed(this.facts)
    }
}

export function switchAvailable(
    detail = 'Global DNS switch fake is available.'
): FailoverSwitchAvailability {
    return { available: true, dependency: 'global-dns-switch', detail }
}

export function switchUnavailable(
    over: Partial<{
        code: string
        dependency: string
        reason: string
        manualPath: string
    }> = {}
): FailoverSwitchAvailability {
    return {
        available: false,
        code: over.code ?? 'dns_switch_unavailable',
        dependency: over.dependency ?? 'global-dns-switch',
        reason:
            over.reason ??
            'No real global DNS/entry traffic switch capability is configured.',
        manualPath:
            over.manualPath ??
            'docs/feature-wave/B05-dr-runbook.md §6 Multi-region failover (manual)',
    }
}

export function capabilityFailure(input: {
    readonly code: string
    readonly dependency?: string
    readonly reason?: string
    readonly manualPath?: string
}): FailoverCapabilityRefusal {
    return new FailoverCapabilityRefusal({
        code: input.code,
        dependency: input.dependency ?? 'global-dns-switch',
        reason: input.reason ?? `Capability refused with ${input.code}.`,
        manualPath:
            input.manualPath ??
            'docs/feature-wave/B05-dr-runbook.md §6 Multi-region failover (manual)',
    })
}

export type FakeSwitchBehavior = {
    readonly availability?: () => Effect.Effect<FailoverSwitchAvailability>
    readonly switchTraffic?: () => Effect.Effect<
        FailoverSwitchResult,
        FailoverCapabilityRefusal
    >
    readonly verifyTraffic?: () => Effect.Effect<
        FailoverSwitchResult,
        FailoverCapabilityRefusal
    >
    readonly rollbackTraffic?: () => Effect.Effect<
        FailoverSwitchResult,
        FailoverCapabilityRefusal
    >
}

export class FakeSwitchPort implements FailoverSwitchPortShape {
    availabilityCalls = 0
    switchCalls: unknown[] = []
    verifyCalls: unknown[] = []
    rollbackCalls: unknown[] = []
    behavior: FakeSwitchBehavior

    constructor(behavior: FakeSwitchBehavior = {}) {
        this.behavior = behavior
    }

    availability(): ReturnType<FailoverSwitchPortShape['availability']> {
        this.availabilityCalls += 1
        return (
            this.behavior.availability?.() ?? Effect.succeed(switchAvailable())
        )
    }

    switchTraffic(
        input: unknown
    ): ReturnType<FailoverSwitchPortShape['switchTraffic']> {
        this.switchCalls.push(input)
        return (
            this.behavior.switchTraffic?.() ??
            Effect.succeed({ detail: 'Traffic switched to the target region.' })
        )
    }

    verifyTraffic(
        input: unknown
    ): ReturnType<FailoverSwitchPortShape['verifyTraffic']> {
        this.verifyCalls.push(input)
        return (
            this.behavior.verifyTraffic?.() ??
            Effect.succeed({ detail: 'Target traffic verified.' })
        )
    }

    rollbackTraffic(
        input: unknown
    ): ReturnType<FailoverSwitchPortShape['rollbackTraffic']> {
        this.rollbackCalls.push(input)
        return (
            this.behavior.rollbackTraffic?.() ??
            Effect.succeed({ detail: 'Traffic restored to the source region.' })
        )
    }
}

export class InMemoryFailoverRepository implements FailoverExecutionRepositoryShape {
    executions = new Map<string, FleetFailoverExecutionRow>()
    steps = new Map<string, FleetFailoverExecutionStepRow[]>()
    idempotency = new Map<string, FleetFailoverIdempotencyRow>()
    drills = new Map<string, FleetGameDayDrillRow>()
    audits: FleetFailoverAuditEventRow[] = []
    insertedStepKeys: string[] = []

    insertExecution(
        values: NewFleetFailoverExecutionRow
    ): ReturnType<FailoverExecutionRepositoryShape['insertExecution']> {
        const existingActive = [...this.executions.values()].find(
            (row) =>
                row.organizationId === values.organizationId &&
                row.scopeKey === values.scopeKey &&
                (row.status === 'pending' || row.status === 'running')
        )
        if (
            existingActive !== undefined &&
            (values.status === 'pending' || values.status === 'running')
        ) {
            return Effect.fail(
                new FailoverExecutionConflictError({
                    code: 'execution_in_progress',
                    reason: 'An active failover execution already exists for this tenant/environment.',
                    existingExecutionId: existingActive.id,
                })
            )
        }
        const now = new Date()
        const row: FleetFailoverExecutionRow = {
            id: values.id ?? nextId('exec'),
            organizationId: values.organizationId,
            scopeKey: values.scopeKey,
            environmentId: values.environmentId ?? null,
            projectId: values.projectId ?? null,
            fromRegion: values.fromRegion,
            toRegion: values.toRegion,
            mode: values.mode,
            status: values.status,
            simulation: values.simulation ?? false,
            idempotencyKey: values.idempotencyKey,
            plan: values.plan ?? {},
            preflight: values.preflight ?? {},
            preflightStatus: values.preflightStatus ?? 'pending',
            refusalCode: values.refusalCode ?? null,
            refusalDependency: values.refusalDependency ?? null,
            refusalManualPath: values.refusalManualPath ?? null,
            refusalReason: values.refusalReason ?? null,
            checkpoint: values.checkpoint ?? {},
            rowVersion: values.rowVersion ?? 1,
            createdBy: values.createdBy,
            updatedBy: values.updatedBy,
            startedAt: values.startedAt ?? null,
            finishedAt: values.finishedAt ?? null,
            createdAt: values.createdAt ?? now,
            updatedAt: values.updatedAt ?? now,
        }
        this.executions.set(row.id, row)
        return Effect.succeed(row)
    }

    findExecution(
        organizationId: string,
        id: string
    ): ReturnType<FailoverExecutionRepositoryShape['findExecution']> {
        const row = this.executions.get(id)
        return Effect.succeed(
            row?.organizationId === organizationId ? row : null
        )
    }

    findActiveExecution(
        organizationId: string,
        scopeKey: string
    ): ReturnType<FailoverExecutionRepositoryShape['findActiveExecution']> {
        const row = [...this.executions.values()].find(
            (candidate) =>
                candidate.organizationId === organizationId &&
                candidate.scopeKey === scopeKey &&
                (candidate.status === 'pending' ||
                    candidate.status === 'running')
        )
        return Effect.succeed(row ?? null)
    }

    listExecutions(
        filter: FailoverExecutionListFilter
    ): ReturnType<FailoverExecutionRepositoryShape['listExecutions']> {
        const rows = [...this.executions.values()]
            .filter(
                (row) =>
                    row.organizationId === filter.organizationId &&
                    (filter.environmentId === undefined ||
                        row.environmentId === filter.environmentId) &&
                    (filter.mode === undefined || row.mode === filter.mode) &&
                    (filter.status === undefined ||
                        row.status === filter.status)
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .slice(0, filter.limit)
        return Effect.succeed(rows)
    }

    updateExecution(
        input: UpdateExecutionInput
    ): ReturnType<FailoverExecutionRepositoryShape['updateExecution']> {
        const row = this.executions.get(input.id)
        if (
            row?.organizationId !== input.organizationId ||
            row.rowVersion !== input.expectedRowVersion
        ) {
            return Effect.fail(
                new FailoverExecutionConflictError({
                    code: 'row_version_conflict',
                    reason: 'The failover execution changed concurrently; reload and retry.',
                    existingExecutionId: input.id,
                })
            )
        }
        const updated: FleetFailoverExecutionRow = {
            ...row,
            ...(input.patch as Partial<FleetFailoverExecutionRow>),
            rowVersion: input.expectedRowVersion + 1,
        }
        this.executions.set(row.id, updated)
        return Effect.succeed(updated)
    }

    insertSteps(
        values: readonly NewFleetFailoverExecutionStepRow[]
    ): ReturnType<FailoverExecutionRepositoryShape['insertSteps']> {
        const now = new Date()
        const created = values.map((value) => {
            const row: FleetFailoverExecutionStepRow = {
                id: value.id ?? nextId('step'),
                executionId: value.executionId,
                stepKey: value.stepKey,
                kind: value.kind,
                sequence: value.sequence ?? 0,
                status: value.status,
                dependency: value.dependency ?? null,
                idempotencyKey: value.idempotencyKey,
                attempts: value.attempts ?? 0,
                simulation: value.simulation ?? false,
                detail: value.detail ?? '',
                output: value.output ?? {},
                refusalCode: value.refusalCode ?? null,
                refusalDependency: value.refusalDependency ?? null,
                refusalManualPath: value.refusalManualPath ?? null,
                refusalReason: value.refusalReason ?? null,
                startedAt: value.startedAt ?? null,
                finishedAt: value.finishedAt ?? null,
                createdAt: value.createdAt ?? now,
                updatedAt: value.updatedAt ?? now,
            }
            const list = this.steps.get(row.executionId) ?? []
            const existingIndex = list.findIndex(
                (step) => step.stepKey === row.stepKey
            )
            if (existingIndex >= 0) {
                list[existingIndex] = row
            } else {
                list.push(row)
            }
            this.steps.set(row.executionId, list)
            this.insertedStepKeys.push(row.stepKey)
            return row
        })
        return Effect.succeed(created)
    }

    listSteps(
        executionId: string
    ): ReturnType<FailoverExecutionRepositoryShape['listSteps']> {
        const rows = [...(this.steps.get(executionId) ?? [])].sort(
            (a, b) => a.sequence - b.sequence
        )
        return Effect.succeed(rows)
    }

    updateStep(
        input: UpdateStepInput
    ): ReturnType<FailoverExecutionRepositoryShape['updateStep']> {
        const list = this.steps.get(input.executionId) ?? []
        const index = list.findIndex((step) => step.stepKey === input.stepKey)
        const existing = list[index]
        if (existing === undefined) return Effect.succeed(null)
        if (
            input.expectedStatus !== undefined &&
            existing.status !== input.expectedStatus
        ) {
            return Effect.succeed(null)
        }
        const updated: FleetFailoverExecutionStepRow = {
            ...existing,
            ...(input.patch as Partial<FleetFailoverExecutionStepRow>),
            updatedAt: input.patch.updatedAt ?? new Date(),
        }
        list[index] = updated
        this.steps.set(input.executionId, list)
        return Effect.succeed(updated)
    }

    findIdempotency(
        organizationId: string,
        operation: FailoverOperation,
        idempotencyKey: string
    ): ReturnType<FailoverExecutionRepositoryShape['findIdempotency']> {
        const key = `${organizationId}|${operation}|${idempotencyKey}`
        return Effect.succeed(this.idempotency.get(key) ?? null)
    }

    insertIdempotency(
        values: NewFleetFailoverIdempotencyRow
    ): ReturnType<FailoverExecutionRepositoryShape['insertIdempotency']> {
        const key = `${values.organizationId}|${values.operation}|${values.idempotencyKey}`
        if (this.idempotency.has(key)) {
            return Effect.fail(
                new FailoverExecutionConflictError({
                    code: 'idempotency_conflict',
                    reason: 'That idempotency key was already used for a different request.',
                    existingExecutionId: null,
                })
            )
        }
        const row: FleetFailoverIdempotencyRow = {
            id: values.id ?? nextId('idem'),
            organizationId: values.organizationId,
            operation: values.operation,
            idempotencyKey: values.idempotencyKey,
            requestHash: values.requestHash,
            executionId: values.executionId ?? null,
            drillId: values.drillId ?? null,
            createdAt: values.createdAt ?? new Date(),
        }
        this.idempotency.set(key, row)
        return Effect.succeed(row)
    }

    appendAudit(
        values: NewFleetFailoverAuditEventRow
    ): ReturnType<FailoverExecutionRepositoryShape['appendAudit']> {
        const row: FleetFailoverAuditEventRow = {
            id: values.id ?? nextId('audit'),
            organizationId: values.organizationId,
            executionId: values.executionId ?? null,
            drillId: values.drillId ?? null,
            actorId: values.actorId,
            action: values.action,
            detail: values.detail ?? {},
            createdAt: values.createdAt ?? new Date(),
        }
        this.audits.push(row)
        return Effect.succeed(row)
    }

    insertDrill(
        values: NewFleetGameDayDrillRow
    ): ReturnType<FailoverExecutionRepositoryShape['insertDrill']> {
        const duplicate = [...this.drills.values()].find(
            (row) =>
                row.organizationId === values.organizationId &&
                row.idempotencyKey === values.idempotencyKey
        )
        if (duplicate !== undefined) {
            return Effect.fail(
                new FailoverExecutionConflictError({
                    code: 'idempotency_conflict',
                    reason: 'That idempotency key was already used for a different drill request.',
                    existingExecutionId: null,
                })
            )
        }
        const now = new Date()
        const row: FleetGameDayDrillRow = {
            id: values.id ?? nextId('drill'),
            organizationId: values.organizationId,
            environmentId: values.environmentId ?? null,
            projectId: values.projectId ?? null,
            scenario: values.scenario,
            simulation: true,
            fromRegion: values.fromRegion,
            toRegion: values.toRegion,
            status: values.status ?? 'planned',
            checklist: values.checklist ?? [],
            notes: values.notes ?? '',
            results: values.results ?? {},
            idempotencyKey: values.idempotencyKey,
            createdBy: values.createdBy,
            executionId: values.executionId ?? null,
            createdAt: values.createdAt ?? now,
            updatedAt: values.updatedAt ?? now,
        }
        this.drills.set(row.id, row)
        return Effect.succeed(row)
    }

    findDrill(
        organizationId: string,
        id: string
    ): ReturnType<FailoverExecutionRepositoryShape['findDrill']> {
        const row = this.drills.get(id)
        return Effect.succeed(
            row?.organizationId === organizationId ? row : null
        )
    }

    listDrills(
        filter: FailoverDrillListFilter
    ): ReturnType<FailoverExecutionRepositoryShape['listDrills']> {
        const rows = [...this.drills.values()]
            .filter(
                (row) =>
                    row.organizationId === filter.organizationId &&
                    (filter.environmentId === undefined ||
                        row.environmentId === filter.environmentId) &&
                    (filter.status === undefined ||
                        row.status === filter.status)
            )
            .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
            .slice(0, filter.limit)
        return Effect.succeed(rows)
    }

    updateDrill(
        input: UpdateDrillInput
    ): ReturnType<FailoverExecutionRepositoryShape['updateDrill']> {
        const row = this.drills.get(input.id)
        if (row?.organizationId !== input.organizationId) {
            return Effect.succeed(null)
        }
        const updated: FleetGameDayDrillRow = {
            ...row,
            ...(input.patch as Partial<FleetGameDayDrillRow>),
        }
        this.drills.set(row.id, updated)
        return Effect.succeed(updated)
    }
}
