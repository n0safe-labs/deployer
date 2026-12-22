import {
    DRIFT_DOCKER_DEPENDENCY,
    DRIFT_DOCKER_UNAVAILABLE_CODE,
    DRIFT_RECONCILIATION_MANUAL_PATH,
    DRIFT_TRIGGER_DEPENDENCY,
    DRIFT_TRIGGER_UNAVAILABLE_CODE,
} from '@deployer/fleet-contracts/modules/drift-reconciliation/schemas'
import type {
    DriftPolicyMode,
    DriftRefusal,
} from '@deployer/fleet-contracts/modules/drift-reconciliation/schemas'

import type {
    ServiceActualState,
    ServiceDesiredState,
} from './drift-reconciliation.service'

export const DRIFT_MANAGED_LABEL = 'deployer.managed'
export const DRIFT_MANAGED_REASON_LABEL = 'deployer.managed_reason'
export const DRIFT_DEPLOYMENT_ID_LABEL = 'deployer.deployment_id'
export const DRIFT_SERVICE_ID_LABEL = 'deployer.service_id'
export const DRIFT_ENVIRONMENT_LABEL = 'deployer.environment'
export const DRIFT_IMAGE_REF_LABEL = 'deployer.image_ref'
export const DRIFT_PROJECT_ID_LABEL = 'deployer.project_id'
export const DRIFT_DEPLOYMENT_EXECUTION_REASON = 'deployment_execution'

export const DRIFT_MANUAL_PATH = DRIFT_RECONCILIATION_MANUAL_PATH
export const DRIFT_DOCKER_DEPENDENCY_NAME = DRIFT_DOCKER_DEPENDENCY
export const DRIFT_DOCKER_UNAVAILABLE = DRIFT_DOCKER_UNAVAILABLE_CODE
export const DRIFT_TRIGGER_DEPENDENCY_NAME = DRIFT_TRIGGER_DEPENDENCY
export const DRIFT_TRIGGER_UNAVAILABLE = DRIFT_TRIGGER_UNAVAILABLE_CODE

export const DEFAULT_DRIFT_POLICY_MODE: DriftPolicyMode = 'alert'
export const DEFAULT_DRIFT_COOLDOWN_SECONDS = 300
export const DEFAULT_DRIFT_PAUSE_SECONDS = 900
export const DRIFT_SCHEDULER_ACTOR_ID = 'system:drift-reconcile-scheduler'

export type DriftObservedWorkload = {
    readonly serviceId: string
    readonly environment: string | null
    readonly deploymentId: string | undefined
    readonly imageRef: string | undefined
    readonly projectId: string | null
    readonly source: 'container' | 'swarm_service'
}

export type DriftPolicyDecision =
    'ignored' | 'alert' | 'reconcile' | 'skipped_paused' | 'skipped_cooldown'

export function driftScopeKeyOf(
    organizationId: string,
    environment: string
): string {
    return `${organizationId}|${environment}`
}

export function expectedImageRefOf(
    containerImage: string | null,
    imageDigest: string | null
): string {
    return containerImage ?? imageDigest ?? ''
}

export function describeDriftError(error: unknown): string {
    if (error instanceof Error && error.message.length > 0) {
        return error.message
    }
    if (typeof error === 'string' && error.length > 0) return error
    if (typeof error === 'object' && error !== null) {
        const record = error as Record<string, unknown>
        const message = record.message
        if (typeof message === 'string' && message.length > 0) return message
        const reason = record.reason
        if (typeof reason === 'string' && reason.length > 0) return reason
    }
    return 'The dependency returned an unknown error.'
}

export function dockerRefusal(reason: string): DriftRefusal {
    return {
        code: DRIFT_DOCKER_UNAVAILABLE,
        dependency: DRIFT_DOCKER_DEPENDENCY,
        reason,
        manualPath: DRIFT_MANUAL_PATH,
    }
}

export function triggerRefusal(
    reason: string,
    code: string = DRIFT_TRIGGER_UNAVAILABLE
): DriftRefusal {
    return {
        code,
        dependency: DRIFT_TRIGGER_DEPENDENCY,
        reason,
        manualPath: DRIFT_MANUAL_PATH,
    }
}

export function isManagedDeploymentLabels(
    labels: Readonly<Record<string, string | undefined>>
): boolean {
    return (
        labels[DRIFT_MANAGED_LABEL] === 'true' &&
        labels[DRIFT_MANAGED_REASON_LABEL] === DRIFT_DEPLOYMENT_EXECUTION_REASON
    )
}

function nonEmpty(value: string | undefined): string | undefined {
    if (value === undefined) return undefined
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
}

/**
 * Project Docker container / Swarm service labels onto one observed workload.
 * Only managed deployment-execution workloads with a service id are drift
 * actual-state evidence; compose stacks, databases and runtime-app children
 * carry other `managed_reason` values and are ignored.
 */
export function observationFromLabels(input: {
    readonly labels: Readonly<Record<string, string | undefined>>
    readonly image?: string | undefined
    readonly source: 'container' | 'swarm_service'
}): DriftObservedWorkload | null {
    if (!isManagedDeploymentLabels(input.labels)) return null
    const serviceId = nonEmpty(input.labels[DRIFT_SERVICE_ID_LABEL])
    if (serviceId === undefined) return null
    const environment = nonEmpty(input.labels[DRIFT_ENVIRONMENT_LABEL])
    const deploymentId = nonEmpty(input.labels[DRIFT_DEPLOYMENT_ID_LABEL])
    const imageRef =
        nonEmpty(input.labels[DRIFT_IMAGE_REF_LABEL]) ?? nonEmpty(input.image)
    const projectId = nonEmpty(input.labels[DRIFT_PROJECT_ID_LABEL]) ?? null
    return {
        serviceId,
        environment: environment ?? null,
        deploymentId,
        imageRef,
        projectId,
        source: input.source,
    }
}

/**
 * Join desired services with observed workloads for one environment. Multiple
 * running containers can exist during a rollout: prefer the observation that
 * matches the desired deployment id so an in-progress overlap does not raise a
 * false drift, then any observation that names a deployment, then the first.
 */
export function mapActualStates(
    observations: readonly DriftObservedWorkload[],
    desired: readonly ServiceDesiredState[],
    environment: string
): {
    readonly actualStates: ServiceActualState[]
    readonly selected: Map<string, DriftObservedWorkload>
} {
    const actualStates: ServiceActualState[] = []
    const selected = new Map<string, DriftObservedWorkload>()
    for (const want of desired) {
        const candidates = observations.filter(
            (observation) =>
                observation.serviceId === want.serviceId &&
                observation.environment === environment
        )
        const chosen =
            candidates.find(
                (observation) =>
                    observation.deploymentId === want.expectedDeploymentId
            ) ??
            candidates.find(
                (observation) => observation.deploymentId !== undefined
            ) ??
            candidates[0]
        if (chosen === undefined) continue
        selected.set(want.serviceId, chosen)
        actualStates.push({
            serviceId: want.serviceId,
            currentDeploymentId: chosen.deploymentId,
            currentImageRef: chosen.imageRef,
            lastStatus: 'success',
        })
    }
    return { actualStates, selected }
}

export function isPauseActive(
    pausedUntil: Date | null | undefined,
    now: Date
): boolean {
    return (
        pausedUntil !== null &&
        pausedUntil !== undefined &&
        pausedUntil.getTime() > now.getTime()
    )
}

export function policyDecisionOf(input: {
    readonly mode: DriftPolicyMode
    readonly pausedUntil: Date | null | undefined
    readonly cooldownUntil: Date | null | undefined
    readonly now: Date
}): DriftPolicyDecision {
    if (input.mode === 'ignore') return 'ignored'
    if (input.mode === 'alert') return 'alert'
    if (isPauseActive(input.pausedUntil, input.now)) return 'skipped_paused'
    if (
        input.cooldownUntil !== null &&
        input.cooldownUntil !== undefined &&
        input.cooldownUntil.getTime() > input.now.getTime()
    ) {
        return 'skipped_cooldown'
    }
    return 'reconcile'
}

export function addSeconds(date: Date, seconds: number): Date {
    return new Date(date.getTime() + seconds * 1000)
}

export function reportStatusForOutcomes(input: {
    readonly driftDetected: boolean
    readonly mode: DriftPolicyMode
    readonly triggeredCount: number
    readonly refusedCount: number
}): 'clean' | 'ignored' | 'drifted' | 'reconciled' | 'partial' | 'refused' {
    if (!input.driftDetected) return 'clean'
    if (input.mode === 'ignore') return 'ignored'
    if (input.mode === 'alert') return 'drifted'
    if (input.triggeredCount > 0 && input.refusedCount > 0) return 'partial'
    if (input.refusedCount > 0) return 'refused'
    if (input.triggeredCount > 0) return 'reconciled'
    return 'drifted'
}
