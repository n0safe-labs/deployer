import {
    SAFE_FAULT_MAX_PLAN_ITEMS,
    SAFE_FAULT_RUNBOOK_PATH,
    type SafeFaultDrillCatalogueEntry,
    type SafeFaultDrillInjectionStatus,
    type SafeFaultDrillKind,
    type SafeFaultDrillMetrics,
    type SafeFaultDrillOutcome,
    type SafeFaultDrillPlanItem,
    type SafeFaultDrillReport,
    type SafeFaultDrillTimelineEvent,
    type SafeFaultDrillInjection,
} from '@deployer/fleet-contracts/modules/game-day-drills/schemas'

import {
    SAFE_FAULT_REFUSAL_CODES,
    type SafeFaultRefusalCode,
} from './game-day-drills.errors'

export const SAFE_FAULT_CATALOGUE: readonly SafeFaultDrillCatalogueEntry[] = [
    {
        kind: 'stop_replica',
        label: 'Stop a service replica',
        description:
            'Stop one replica of a Swarm service and verify the scheduler restores it during recovery.',
        reversible: true,
        targetKind: 'service-replica',
        requires: ['cluster-membership', 'swarm-service-control'],
    },
    {
        kind: 'kill_pg_task',
        label: 'Kill a Postgres backend task',
        description:
            'Terminate one Postgres backend task and verify the task/connection recovers.',
        reversible: true,
        targetKind: 'postgres-task',
        requires: ['platform-backup', 'postgres-control'],
    },
    {
        kind: 'drop_wireguard',
        label: 'Drop a WireGuard peer',
        description:
            'Drop one WireGuard peer tunnel and restore the peer during recovery.',
        reversible: true,
        targetKind: 'wireguard-peer',
        requires: ['cluster-membership', 'wireguard-control'],
    },
    {
        kind: 'block_api_door',
        label: 'Block an API door lane',
        description: 'Block one API door lane and unblock it during recovery.',
        reversible: true,
        targetKind: 'api-door-lane',
        requires: ['cluster-membership', 'api-door-control'],
    },
]

export type FaultPlanValidationDecision =
    | {
          readonly ok: true
          readonly plan: readonly SafeFaultDrillPlanItem[]
      }
    | {
          readonly ok: false
          readonly code: 'invalid_fault_plan'
          readonly reason: string
      }

function canonicalTarget(target: Record<string, unknown>): string {
    const canonical = (value: unknown): unknown => {
        if (Array.isArray(value)) return value.map(canonical)
        if (value !== null && typeof value === 'object') {
            const record = value as Record<string, unknown>
            const sorted: Record<string, unknown> = {}
            for (const key of Object.keys(record).sort()) {
                const entry = record[key]
                if (entry !== undefined) sorted[key] = canonical(entry)
            }
            return sorted
        }
        return value
    }
    return JSON.stringify(canonical(target))
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function validateFaultPlan(
    faults: readonly SafeFaultDrillPlanItem[]
): FaultPlanValidationDecision {
    if (faults.length === 0) {
        return {
            ok: false,
            code: 'invalid_fault_plan',
            reason: 'The fault plan must contain at least one fault.',
        }
    }
    if (faults.length > SAFE_FAULT_MAX_PLAN_ITEMS) {
        return {
            ok: false,
            code: 'invalid_fault_plan',
            reason: `The fault plan may contain at most ${String(SAFE_FAULT_MAX_PLAN_ITEMS)} faults (got ${String(faults.length)}).`,
        }
    }
    const known = new Set(
        SAFE_FAULT_CATALOGUE.map((entry) => entry.kind as string)
    )
    const seen = new Set<string>()
    for (const fault of faults) {
        if (!known.has(fault.kind)) {
            return {
                ok: false,
                code: 'invalid_fault_plan',
                reason: `Unknown fault kind '${fault.kind}'.`,
            }
        }
        if (
            !isRecord(fault.target) ||
            Object.keys(fault.target).length === 0
        ) {
            return {
                ok: false,
                code: 'invalid_fault_plan',
                reason: `Fault '${fault.kind}' must name a non-empty target object.`,
            }
        }
        const key = `${fault.kind}:${canonicalTarget(fault.target)}`
        if (seen.has(key)) {
            return {
                ok: false,
                code: 'invalid_fault_plan',
                reason: `Fault plan contains a duplicate '${fault.kind}' target.`,
            }
        }
        seen.add(key)
    }
    return {
        ok: true,
        plan: faults.map((fault) => ({
            kind: fault.kind,
            target: { ...fault.target },
        })),
    }
}

export type SafeFaultClusterNodesFact =
    | {
          readonly available: true
          readonly activeNodes: number
          readonly managerNodes: number
      }
    | {
          readonly available: false
          readonly dependency: string
          readonly manualPath: string
          readonly reason: string
      }

export type SafeFaultBackupFreshnessFact =
    | {
          readonly available: true
          readonly latestCompletedAt: string
          readonly ageMs: number
      }
    | {
          readonly available: false
          readonly dependency: string
          readonly manualPath: string
          readonly reason: string
      }

export type SafeFaultBlastRadiusFact =
    | {
          readonly available: true
          readonly affectedTargets: number
          readonly affectedServices: number
      }
    | {
          readonly available: false
          readonly dependency: string
          readonly manualPath: string
          readonly reason: string
      }

export type SafeFaultAbortAvailabilityFact =
    | { readonly available: true }
    | {
          readonly available: false
          readonly dependency: string
          readonly manualPath: string
          readonly reason: string
      }

export type SafeFaultRefusal = {
    readonly code: SafeFaultRefusalCode
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string
}

export type SafeFaultPreconditionInput = {
    readonly nodes: SafeFaultClusterNodesFact
    readonly backup: SafeFaultBackupFreshnessFact
    readonly blast: SafeFaultBlastRadiusFact
    readonly blastCap: number
    readonly maxBackupAgeMs: number
    readonly abortAvailable: boolean
}

export type SafeFaultPreconditionDecision =
    | { readonly ok: true }
    | { readonly ok: false; readonly refusal: SafeFaultRefusal }

function refuse(
    code: SafeFaultRefusalCode,
    dependency: string,
    reason: string,
    manualPath: string = SAFE_FAULT_RUNBOOK_PATH
): SafeFaultPreconditionDecision {
    return {
        ok: false,
        refusal: { code, dependency, reason, manualPath },
    }
}

export function evaluateDrillPreconditions(
    input: SafeFaultPreconditionInput
): SafeFaultPreconditionDecision {
    const { nodes, backup, blast } = input

    if (!nodes.available) {
        return refuse(
            SAFE_FAULT_REFUSAL_CODES.multi_node_required,
            nodes.dependency !== '' ? nodes.dependency : 'cluster-membership',
            nodes.reason,
            nodes.manualPath !== '' ? nodes.manualPath : SAFE_FAULT_RUNBOOK_PATH
        )
    }
    if (nodes.activeNodes < 2) {
        return refuse(
            SAFE_FAULT_REFUSAL_CODES.multi_node_required,
            'cluster-membership',
            `At least 2 active cluster nodes are required before injecting faults (active=${String(nodes.activeNodes)}, managers=${String(nodes.managerNodes)}).`
        )
    }

    if (!backup.available) {
        return refuse(
            SAFE_FAULT_REFUSAL_CODES.fresh_backup_required,
            backup.dependency !== '' ? backup.dependency : 'platform-backup',
            backup.reason,
            backup.manualPath !== ''
                ? backup.manualPath
                : SAFE_FAULT_RUNBOOK_PATH
        )
    }
    if (!Number.isFinite(backup.ageMs) || backup.ageMs < 0) {
        return refuse(
            SAFE_FAULT_REFUSAL_CODES.fresh_backup_required,
            'platform-backup',
            'The latest completed backup age is unknown; refusing to inject faults without a fresh backup.'
        )
    }
    if (backup.ageMs > input.maxBackupAgeMs) {
        return refuse(
            SAFE_FAULT_REFUSAL_CODES.fresh_backup_required,
            'platform-backup',
            `Latest completed backup (${backup.latestCompletedAt}) is ${String(backup.ageMs)}ms old, older than the ${String(input.maxBackupAgeMs)}ms limit.`
        )
    }

    if (!blast.available) {
        return refuse(
            SAFE_FAULT_REFUSAL_CODES.blast_cap_exceeded,
            blast.dependency !== '' ? blast.dependency : 'drill-facts',
            `Blast radius could not be determined: ${blast.reason}`,
            blast.manualPath !== '' ? blast.manualPath : SAFE_FAULT_RUNBOOK_PATH
        )
    }
    if (
        blast.affectedTargets > input.blastCap ||
        blast.affectedServices > input.blastCap
    ) {
        return refuse(
            SAFE_FAULT_REFUSAL_CODES.blast_cap_exceeded,
            'blast-radius',
            `Fault plan affects ${String(blast.affectedTargets)} target(s) and ${String(blast.affectedServices)} service(s), exceeding blastCap ${String(input.blastCap)}.`
        )
    }

    if (!input.abortAvailable) {
        return refuse(
            SAFE_FAULT_REFUSAL_CODES.abort_unavailable,
            'drill-abort',
            'Drill abort control is unavailable; refusing to inject a fault that cannot be cancelled.'
        )
    }

    return { ok: true }
}

export type SafeFaultTimelineMetricEvent = {
    readonly kind: string
    readonly at: Date | string
}

export type SafeFaultInjectionMetricRow = {
    readonly status?: string
    readonly injectedAt: Date | string | null
    readonly revertedAt: Date | string | null
}

function toMillis(value: Date | string | null | undefined): number | null {
    if (value === null || value === undefined) return null
    const millis = value instanceof Date ? value.getTime() : Date.parse(value)
    return Number.isFinite(millis) ? millis : null
}

function span(start: number | null, end: number | null): number {
    if (start === null || end === null) return 0
    return Math.max(0, Math.round(end - start))
}

function minOrNull(values: readonly (number | null)[]): number | null {
    const defined = values.filter((value): value is number => value !== null)
    return defined.length === 0 ? null : Math.min(...defined)
}

function maxOrNull(values: readonly (number | null)[]): number | null {
    const defined = values.filter((value): value is number => value !== null)
    return defined.length === 0 ? null : Math.max(...defined)
}

/**
 * Compute persisted drill timings:
 * - injectionMs: injection start (or first injected fault) to last injected fault
 * - observationMs: observation_started to observation_completed
 * - recoveryMs: reclaim start (or first recovery event) to last verified recovery
 * - rtoMs: first fault injected to last recovery verified / completion
 */
export function computeDrillMetrics(
    timeline: readonly SafeFaultTimelineMetricEvent[],
    injections: readonly SafeFaultInjectionMetricRow[]
): SafeFaultDrillMetrics {
    const atOf = (kind: string): number | null => {
        const event = timeline.find((candidate) => candidate.kind === kind)
        return event === undefined ? null : toMillis(event.at)
    }
    const timesOf = (kind: string): number[] =>
        timeline
            .filter((candidate) => candidate.kind === kind)
            .map((candidate) => toMillis(candidate.at))
            .filter((value): value is number => value !== null)

    const injectedTimes = injections
        .map((injection) => toMillis(injection.injectedAt))
        .filter((value): value is number => value !== null)
    const revertedTimes = injections
        .map((injection) => toMillis(injection.revertedAt))
        .filter((value): value is number => value !== null)

    const firstInjected = minOrNull([
        ...injectedTimes,
        ...timesOf('fault_injected'),
    ])
    const lastInjected = maxOrNull([
        ...injectedTimes,
        ...timesOf('fault_injected'),
    ])
    const injectionStartedAt = atOf('injection_started') ?? firstInjected
    const injectionMs = span(injectionStartedAt, lastInjected)

    const observationStartedAt = atOf('observation_started')
    const observationCompletedAt = atOf('observation_completed')
    const observationMs = span(observationStartedAt, observationCompletedAt)

    const revertedEventTimes = timesOf('fault_reverted')
    const reclaimStartedAt =
        atOf('reclaim_started') ??
        atOf('fault_revert_failed') ??
        minOrNull([...revertedTimes, ...revertedEventTimes]) ??
        lastInjected
    const lastRecovered = maxOrNull([...revertedTimes, ...revertedEventTimes])
    const recoveryEnd =
        lastRecovered ?? atOf('completed') ?? atOf('aborted') ?? null
    const recoveryMs = span(
        atOf('reclaim_started') ?? reclaimStartedAt,
        recoveryEnd
    )

    const terminalAt = maxOrNull([
        atOf('completed'),
        atOf('aborted'),
        atOf('revert_failed'),
        atOf('failed'),
    ])
    const recoveryVerifiedAt = maxOrNull([lastRecovered, terminalAt])
    const rtoMs = span(firstInjected, recoveryVerifiedAt)

    return {
        injectionMs,
        observationMs,
        recoveryMs,
        rtoMs,
    }
}

export type SafeFaultReportDrill = {
    readonly id: string
    readonly scenario: string
}

export type SafeFaultReportInjection = {
    readonly id: string
    readonly sequence: number
    readonly faultKind: SafeFaultDrillKind
    readonly target: Record<string, unknown>
    readonly status: SafeFaultDrillInjectionStatus
    readonly injectedAt: Date | string | null
    readonly revertedAt: Date | string | null
    readonly detail: Record<string, unknown> | null
}

export type SafeFaultReportTimelineEvent = {
    readonly id: string
    readonly sequence: number
    readonly at: Date | string
    readonly kind: string
    readonly faultId: string | null
    readonly detail: Record<string, unknown> | null
}

function isoOrNull(value: Date | string | null): string | null {
    if (value === null) return null
    return value instanceof Date ? value.toISOString() : value
}

function isoRequired(value: Date | string): string {
    return value instanceof Date ? value.toISOString() : value
}

export function toSafeFaultInjectionView(
    injection: SafeFaultReportInjection
): SafeFaultDrillInjection {
    return {
        id: injection.id,
        sequence: injection.sequence,
        kind: injection.faultKind,
        target: injection.target,
        status: injection.status,
        injectedAt: isoOrNull(injection.injectedAt),
        revertedAt: isoOrNull(injection.revertedAt),
        detail: injection.detail,
    }
}

export function toSafeFaultTimelineEventView(
    event: SafeFaultReportTimelineEvent
): SafeFaultDrillTimelineEvent {
    return {
        id: event.id,
        sequence: event.sequence,
        at: isoRequired(event.at),
        kind: event.kind,
        faultId: event.faultId,
        detail: event.detail,
    }
}

export function buildRtoReport(input: {
    readonly drill: SafeFaultReportDrill
    readonly injections: readonly SafeFaultReportInjection[]
    readonly timeline: readonly SafeFaultReportTimelineEvent[]
    readonly outcome: SafeFaultDrillOutcome
    readonly generatedAt: string
}): SafeFaultDrillReport {
    const metrics = computeDrillMetrics(input.timeline, input.injections)
    const faults = input.injections.map(toSafeFaultInjectionView)
    const timelineEvents = input.timeline.map(toSafeFaultTimelineEventView)
    return {
        drillId: input.drill.id,
        scenario: input.drill.scenario,
        outcome: input.outcome,
        generatedAt: input.generatedAt,
        faults,
        timelineEvents,
        injectionMs: metrics.injectionMs,
        observationMs: metrics.observationMs,
        recoveryMs: metrics.recoveryMs,
        rtoMs: metrics.rtoMs,
        recoveryChecks: input.injections.map((injection) => ({
            faultId: injection.id,
            sequence: injection.sequence,
            kind: injection.faultKind,
            target: injection.target,
            status: injection.status,
            injectedAt: isoOrNull(injection.injectedAt),
            revertedAt: isoOrNull(injection.revertedAt),
            recovered: injection.status === 'reverted',
            detail:
                typeof injection.detail?.detail === 'string'
                    ? injection.detail.detail
                    : null,
        })),
    }
}
