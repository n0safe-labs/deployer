import type {
    FailoverDrill,
    FailoverExecution,
    FailoverRefusal,
    FailoverStep,
} from '@deployer/bff-contracts/modules/failover-execution/schemas'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * Pure model for the Fleet DR / failover execution and game-day drill screens.
 *
 * Every view preserves the persisted truth: a refused preflight, a partial
 * compensation, a failed rollback, a stale running checkpoint and a drill
 * simulation are labelled explicitly and never rendered as a clean live
 * success.
 */

export interface FailoverRefusalView {
    readonly code: string
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string
    readonly title: string
    readonly dependencyLabel: string
}

export interface FailoverPreflightStepView {
    readonly key: string
    readonly label: string
    readonly tone: Tone
    readonly statusLabel: string
    readonly detail: string
    readonly refusal: FailoverRefusalView | null
}

export interface FailoverPreflightView {
    readonly statusLabel: string
    readonly tone: Tone
    readonly checkedAt: string
    readonly steps: readonly FailoverPreflightStepView[]
    readonly refusal: FailoverRefusalView | null
}

export interface FailoverStepView {
    readonly key: string
    readonly label: string
    readonly kind: 'preflight' | 'execution' | 'compensation'
    readonly tone: Tone
    readonly statusLabel: string
    readonly detail: string
    readonly simulation: boolean
    readonly attempts: number
    readonly refusal: FailoverRefusalView | null
}

export interface FailoverExecutionView {
    readonly id: string
    readonly title: string
    readonly subtitle: string
    readonly modeLabel: string
    readonly statusLabel: string
    readonly tone: Tone
    readonly simulation: boolean
    readonly simulationLabel: string | null
    readonly refusal: FailoverRefusalView | null
    readonly preflight: FailoverPreflightView | null
    readonly steps: readonly FailoverStepView[]
    readonly checkpoint: Record<string, unknown>
    readonly stale: boolean
    readonly staleLabel: string | null
    readonly rollbackIncomplete: boolean
    readonly canStart: boolean
    readonly canResume: boolean
    readonly canRollback: boolean
}

export interface FailoverDrillChecklistItemView {
    readonly label: string
    readonly checked: boolean
    readonly detail: string | null
}

export interface FailoverDrillView {
    readonly id: string
    readonly title: string
    readonly scenario: string
    readonly statusLabel: string
    readonly tone: Tone
    readonly simulation: true
    readonly simulationLabel: string
    readonly checklist: readonly FailoverDrillChecklistItemView[]
    readonly notes: string
    readonly refusal: FailoverRefusalView | null
    readonly executionId: string | null
    readonly stale: boolean
    readonly staleLabel: string | null
}

export interface FailoverViewOptions {
    readonly now?: number
    readonly staleAfterMs?: number
}

export const FAILOVER_STALE_AFTER_MS = 15 * 60 * 1000

const REFUSAL_PREFIX = 'Refused: '

const STEP_LABELS: Readonly<Record<string, string>> = {
    'dns-switch': 'Global DNS/entry switch capability',
    'target-region': 'Target region availability and readiness',
    'source-primary': 'Source primary liveness and lease',
    'quorum-health': 'Swarm quorum and cluster health',
    'replication-lag': 'Replication lag and dependent resources',
    'verify-target-region': 'Verify target region readiness',
    'switch-traffic': 'Switch global traffic/DNS',
    'verify-traffic': 'Verify switched traffic',
    'compensate:verify-target-region': 'Compensate verify target region',
    'compensate:switch-traffic': 'Roll back global traffic switch',
    'compensate:verify-traffic': 'Compensate verify traffic',
}

function labelFor(key: string): string {
    return STEP_LABELS[key] ?? key.replace(/^preflight:/, '')
}

function isoOf(value: string): number {
    const parsed = Date.parse(value)
    return Number.isNaN(parsed) ? 0 : parsed
}

function isStale(
    updatedAt: string,
    status: string,
    options: FailoverViewOptions | undefined
): boolean {
    if (status !== 'pending' && status !== 'running' && status !== 'planned') {
        return false
    }
    const now = options?.now ?? Date.now()
    const threshold = options?.staleAfterMs ?? FAILOVER_STALE_AFTER_MS
    return now - isoOf(updatedAt) > threshold
}

export function failoverRefusalView(
    refusal: FailoverRefusal | null
): FailoverRefusalView | null {
    if (refusal === null) return null
    return {
        code: refusal.code,
        dependency: refusal.dependency,
        reason: refusal.reason,
        manualPath: refusal.manualPath,
        title: `${REFUSAL_PREFIX}${refusal.code}`,
        dependencyLabel: `Dependency: ${refusal.dependency}`,
    }
}

export function failoverStepTone(status: FailoverStep['status']): Tone {
    switch (status) {
        case 'succeeded':
        case 'passed':
            return 'live'
        case 'running':
        case 'simulated':
            return 'motion'
        case 'failed':
        case 'blocked':
        case 'compensation_failed':
            return 'fault'
        case 'pending':
        case 'skipped':
        case 'compensated':
            return 'idle'
    }
}

export function failoverStepStatusLabel(
    status: FailoverStep['status'],
    simulation = false
): string {
    switch (status) {
        case 'succeeded':
            return simulation ? 'Simulated — succeeded' : 'Succeeded'
        case 'passed':
            return simulation ? 'Simulated — passed' : 'Passed'
        case 'running':
            return 'Running'
        case 'simulated':
            return 'Simulated (dry run)'
        case 'failed':
            return 'Failed'
        case 'blocked':
            return 'Blocked — dependency unavailable'
        case 'compensation_failed':
            return 'Compensation failed — manual follow-up required'
        case 'pending':
            return 'Pending'
        case 'skipped':
            return 'Skipped'
        case 'compensated':
            return 'Compensated'
    }
}

export function failoverStepView(step: FailoverStep): FailoverStepView {
    return {
        key: step.stepKey,
        label: labelFor(step.stepKey),
        kind: step.kind,
        tone: failoverStepTone(step.status),
        statusLabel: failoverStepStatusLabel(step.status, step.simulation),
        detail: step.detail,
        simulation: step.simulation,
        attempts: step.attempts,
        refusal: failoverRefusalView(step.refusal),
    }
}

export function failoverExecutionTone(
    status: FailoverExecution['status'],
    simulation: boolean
): Tone {
    switch (status) {
        case 'succeeded':
            return simulation ? 'motion' : 'live'
        case 'running':
        case 'pending':
            return 'motion'
        case 'partial':
        case 'failed':
        case 'rollback_failed':
        case 'refused':
            return 'fault'
        case 'rolled_back':
            return 'idle'
    }
}

export function failoverExecutionStatusLabel(
    status: FailoverExecution['status'],
    simulation: boolean
): string {
    switch (status) {
        case 'pending':
            return 'Pending — preflight passed, not started'
        case 'running':
            return 'Running'
        case 'succeeded':
            return simulation
                ? 'Simulation succeeded — no live traffic changed'
                : 'Succeeded'
        case 'partial':
            return 'Partial — rollback incomplete'
        case 'failed':
            return 'Failed'
        case 'rolled_back':
            return 'Rolled back — completed steps compensated'
        case 'rollback_failed':
            return 'Rollback failed — manual follow-up required'
        case 'refused':
            return 'Refused — preflight did not pass'
    }
}

export function failoverDrillTone(status: FailoverDrill['status']): Tone {
    switch (status) {
        case 'completed':
            return 'motion'
        case 'planned':
        case 'running':
            return 'motion'
        case 'blocked':
        case 'failed':
            return 'fault'
    }
}

export function failoverDrillStatusLabel(
    status: FailoverDrill['status']
): string {
    switch (status) {
        case 'planned':
            return 'Planned — simulation not run'
        case 'running':
            return 'Running simulation'
        case 'completed':
            return 'Simulation completed — no live traffic changed'
        case 'blocked':
            return 'Simulation blocked — preflight refused'
        case 'failed':
            return 'Simulation failed — manual review required'
    }
}

export function failoverExecutionView(
    execution: FailoverExecution,
    options?: FailoverViewOptions
): FailoverExecutionView {
    const refusal = failoverRefusalView(execution.refusal)
    const preflight =
        execution.preflight === null
            ? null
            : {
                  statusLabel:
                      execution.preflight.status === 'passed'
                          ? 'Preflight passed'
                          : 'Preflight refused',
                  tone:
                      execution.preflight.status === 'passed'
                          ? ('live' as const)
                          : ('fault' as const),
                  checkedAt: execution.preflight.checkedAt,
                  steps: execution.preflight.steps.map((step) => ({
                      key: step.key,
                      label: labelFor(step.key),
                      tone: failoverStepTone(step.status),
                      statusLabel: failoverStepStatusLabel(
                          step.status,
                          execution.mode === 'drill'
                      ),
                      detail: step.detail,
                      refusal: failoverRefusalView(step.refusal),
                  })),
                  refusal: failoverRefusalView(execution.preflight.refusal),
              }
    const stale = isStale(execution.updatedAt, execution.status, options)
    const rollbackIncomplete =
        execution.status === 'partial' || execution.status === 'rollback_failed'
    return {
        id: execution.id,
        title: `${execution.fromRegion} → ${execution.toRegion}`,
        subtitle: `${execution.mode === 'drill' ? 'Drill' : 'Live'} failover · ${execution.steps.length} step(s)`,
        modeLabel: execution.mode === 'drill' ? 'Drill (dry run)' : 'Live',
        statusLabel: failoverExecutionStatusLabel(
            execution.status,
            execution.simulation
        ),
        tone: failoverExecutionTone(execution.status, execution.simulation),
        simulation: execution.simulation,
        simulationLabel: execution.simulation
            ? 'Simulation: true — no live traffic switch was called'
            : null,
        refusal,
        preflight,
        steps: execution.steps.map(failoverStepView),
        checkpoint: execution.checkpoint,
        stale,
        staleLabel: stale
            ? `Stale — no checkpoint update since ${execution.updatedAt}`
            : null,
        rollbackIncomplete,
        canStart: execution.status === 'pending',
        canResume:
            execution.status === 'pending' ||
            execution.status === 'running' ||
            (execution.status === 'refused' && false),
        canRollback:
            execution.status === 'succeeded' ||
            execution.status === 'partial' ||
            execution.status === 'failed' ||
            execution.status === 'rollback_failed' ||
            execution.status === 'rolled_back',
    }
}

export function failoverDrillView(
    drill: FailoverDrill,
    options?: FailoverViewOptions
): FailoverDrillView {
    const results = drill.results
    const refusalRecord =
        results.refusal !== null &&
        typeof results.refusal === 'object' &&
        results.refusal !== undefined
            ? (results.refusal as FailoverRefusal)
            : null
    const refusal = failoverRefusalView(refusalRecord)
    const stale = isStale(drill.updatedAt, drill.status, options)
    const completed = drill.status === 'completed'
    return {
        id: drill.id,
        title: `${drill.fromRegion} → ${drill.toRegion}`,
        scenario: drill.scenario,
        statusLabel: failoverDrillStatusLabel(drill.status),
        tone: failoverDrillTone(drill.status),
        simulation: true,
        simulationLabel: 'Game-day drill · simulation: true',
        checklist: drill.checklist.map((label) => ({
            label,
            checked: completed,
            detail: completed
                ? 'Dry-run check completed; no live traffic changed.'
                : (refusal?.reason ?? null),
        })),
        notes: drill.notes,
        refusal,
        executionId: drill.executionId,
        stale,
        staleLabel: stale
            ? `Stale — no checkpoint update since ${drill.updatedAt}`
            : null,
    }
}
