import { createHash } from 'node:crypto'

import {
    DNS_SWITCH_DEPENDENCY,
    DNS_SWITCH_MANUAL_PATH,
    DNS_SWITCH_UNAVAILABLE_CODE,
    FAILOVER_RUNBOOK_PATH,
} from '@deployer/fleet-contracts/modules/failover-execution/schemas'

export const FAILOVER_DNS_SWITCH_UNAVAILABLE_CODE = DNS_SWITCH_UNAVAILABLE_CODE
export const FAILOVER_DNS_SWITCH_DEPENDENCY = DNS_SWITCH_DEPENDENCY
export const FAILOVER_DNS_SWITCH_MANUAL_PATH = DNS_SWITCH_MANUAL_PATH
export const FAILOVER_RUNBOOK = FAILOVER_RUNBOOK_PATH
export const DEFAULT_MAX_REPLICATION_LAG_SECONDS = 300

export type FailoverFact<T> =
    | {
          readonly available: true
          readonly source: string
          readonly value: T
      }
    | {
          readonly available: false
          readonly source: string
          readonly dependency: string
          readonly reason: string
      }

export type FailoverFacts = {
    readonly targetRegion: FailoverFact<{
        readonly region: string
        readonly available: boolean
        readonly ready: boolean
        readonly detail?: string
    }>
    readonly sourcePrimary: FailoverFact<{
        readonly region: string
        readonly alive: boolean
        readonly leaseHeld: boolean | null
        readonly detail?: string
    }>
    readonly quorum: FailoverFact<{
        readonly healthy: boolean
        readonly managerCount: number | null
        readonly detail?: string
    }>
    readonly replication: FailoverFact<{
        readonly lagSeconds: number
        readonly dependentResourcesReady: boolean
        readonly detail?: string
    }>
}

export type FailoverSwitchAvailability =
    | {
          readonly available: true
          readonly dependency: string
          readonly detail?: string
      }
    | {
          readonly available: false
          readonly code: string
          readonly dependency: string
          readonly reason: string
          readonly manualPath: string
      }

export type FailoverRefusal = {
    readonly code: string
    readonly dependency: string
    readonly reason: string
    readonly manualPath: string
}

export type PreflightStepResult = {
    readonly key: string
    readonly status: 'passed' | 'failed' | 'blocked' | 'simulated'
    readonly detail: string
    readonly dependency: string | null
    readonly refusal: FailoverRefusal | null
}

export type PreflightResult = {
    readonly status: 'passed' | 'refused'
    readonly checkedAt: string
    readonly steps: readonly PreflightStepResult[]
    readonly refusal: FailoverRefusal | null
}

export type FailoverStepPlan = {
    readonly key: string
    readonly sequence: number
    readonly dependency: string | null
}

export const FAILOVER_EXECUTION_STEP_PLAN: readonly FailoverStepPlan[] = [
    {
        key: 'verify-target-region',
        sequence: 10,
        dependency: 'preflight:target-region',
    },
    {
        key: 'switch-traffic',
        sequence: 20,
        dependency: 'verify-target-region',
    },
    {
        key: 'verify-traffic',
        sequence: 30,
        dependency: 'switch-traffic',
    },
]

export const DEFAULT_DRILL_CHECKLIST: readonly string[] = [
    'Resolve the failover plan and target region',
    'Verify target region availability and readiness',
    'Verify source primary liveness and control-plane lease',
    'Verify Swarm manager quorum and cluster health',
    'Verify replication lag and dependent resources',
    'Simulate the global DNS/entry traffic switch without calling it',
    'Verify traffic resolution and service health checks',
]

export function scopeKeyOf(
    organizationId: string,
    environmentId: string | null | undefined
): string {
    return `${organizationId}|${environmentId ?? ''}`
}

function canonicalValue(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(canonicalValue)
    if (value !== null && typeof value === 'object') {
        const record = value as Record<string, unknown>
        const sorted: Record<string, unknown> = {}
        for (const key of Object.keys(record).sort()) {
            const entry = record[key]
            if (entry !== undefined) sorted[key] = canonicalValue(entry)
        }
        return sorted
    }
    return value
}

export function canonicalJson(value: unknown): string {
    return JSON.stringify(canonicalValue(value))
}

export function requestHashOf(value: unknown): string {
    return createHash('sha256')
        .update(canonicalJson(value), 'utf8')
        .digest('hex')
}

function refusalOf(
    code: string,
    dependency: string,
    reason: string,
    manualPath: string = FAILOVER_RUNBOOK
): FailoverRefusal {
    return { code, dependency, reason, manualPath }
}

/**
 * Health gate for the live traffic switch adapter.
 *
 * Reuses the same fact contract as preflight: when a health source is missing
 * or unhealthy it returns the typed refusal (code + dependency + manual
 * runbook) instead of letting the adapter redirect traffic blindly. In the
 * source region only the liveness source's presence is required — a dead
 * source is the reason to fail over, not a reason to refuse.
 */
export function switchHealthRefusal(
    facts: FailoverFacts,
    fromRegion: string,
    toRegion: string,
    maxReplicationLagSeconds?: number
): FailoverRefusal | null {
    const target = facts.targetRegion
    if (!target.available) {
        return refusalOf(
            'target_region_facts_unavailable',
            target.dependency,
            target.reason
        )
    }
    if (!target.value.available) {
        return refusalOf(
            'target_region_unavailable',
            `region:${toRegion}`,
            target.value.detail ??
                `Target region '${toRegion}' has no available nodes.`
        )
    }
    if (!target.value.ready) {
        return refusalOf(
            'target_region_not_ready',
            `region:${toRegion}`,
            target.value.detail ?? `Target region '${toRegion}' is not ready.`
        )
    }
    const source = facts.sourcePrimary
    if (!source.available) {
        return refusalOf(
            'source_primary_facts_unavailable',
            source.dependency,
            source.reason
        )
    }
    const quorum = facts.quorum
    if (!quorum.available) {
        return refusalOf(
            'quorum_facts_unavailable',
            quorum.dependency,
            quorum.reason
        )
    }
    if (!quorum.value.healthy) {
        return refusalOf(
            'quorum_unhealthy',
            'swarm-quorum',
            quorum.value.detail ??
                `Swarm manager quorum/control plane for '${fromRegion}' is not healthy.`
        )
    }
    const replication = facts.replication
    if (!replication.available) {
        return refusalOf(
            'replication_facts_unavailable',
            replication.dependency,
            replication.reason
        )
    }
    if (!replication.value.dependentResourcesReady) {
        return refusalOf(
            'dependent_resources_not_ready',
            'dependent-resources',
            replication.value.detail ??
                'Dependent resources in the target region are not ready.'
        )
    }
    if (
        maxReplicationLagSeconds !== undefined &&
        replication.value.lagSeconds > maxReplicationLagSeconds
    ) {
        return refusalOf(
            'replication_lag_exceeded',
            'replication-lag',
            `Replication lag ${String(replication.value.lagSeconds)}s exceeds the plan limit ${String(maxReplicationLagSeconds)}s.`
        )
    }
    return null
}

/**
 * Evaluate the live/drill preflight from the injected fact sources.
 *
 * A missing source or capability becomes a `blocked` step with a typed refusal
 * naming the dependency and manual path; a fact that is present but false
 * becomes a `failed` step. In drill mode the DNS/entry switch check is
 * explicitly simulated and the switch port is never consulted.
 */
export function evaluatePreflight(input: {
    readonly mode: 'live' | 'drill'
    readonly facts: FailoverFacts
    readonly switchAvailability: FailoverSwitchAvailability | null
    readonly fromRegion: string
    readonly toRegion: string
    readonly maxReplicationLagSeconds: number
    readonly checkedAt: string
}): PreflightResult {
    const steps: PreflightStepResult[] = []
    const push = (step: PreflightStepResult) => steps.push(step)

    if (input.mode === 'drill') {
        push({
            key: 'dns-switch',
            status: 'simulated',
            detail: 'Simulation: game-day drill does not call the live global DNS/entry switch.',
            dependency: null,
            refusal: null,
        })
    } else if (!input.switchAvailability?.available) {
        const unavailable = input.switchAvailability
        const refusal = refusalOf(
            unavailable?.code ?? FAILOVER_DNS_SWITCH_UNAVAILABLE_CODE,
            unavailable?.dependency ?? FAILOVER_DNS_SWITCH_DEPENDENCY,
            unavailable?.reason ??
                'No real global DNS/entry traffic switch capability is configured.',
            unavailable?.manualPath ?? FAILOVER_DNS_SWITCH_MANUAL_PATH
        )
        push({
            key: 'dns-switch',
            status: 'blocked',
            detail: refusal.reason,
            dependency: refusal.dependency,
            refusal,
        })
    } else {
        push({
            key: 'dns-switch',
            status: 'passed',
            detail:
                input.switchAvailability.detail ??
                `Traffic switch capability '${input.switchAvailability.dependency}' is available.`,
            dependency: input.switchAvailability.dependency,
            refusal: null,
        })
    }

    const target = input.facts.targetRegion
    if (!target.available) {
        const refusal = refusalOf(
            'target_region_facts_unavailable',
            target.dependency,
            target.reason
        )
        push({
            key: 'target-region',
            status: 'blocked',
            detail: refusal.reason,
            dependency: refusal.dependency,
            refusal,
        })
    } else if (!target.value.available) {
        const refusal = refusalOf(
            'target_region_unavailable',
            input.toRegion === ''
                ? 'target-region'
                : `region:${input.toRegion}`,
            target.value.detail ??
                `Target region '${input.toRegion}' has no available nodes.`
        )
        push({
            key: 'target-region',
            status: 'failed',
            detail: refusal.reason,
            dependency: refusal.dependency,
            refusal,
        })
    } else if (!target.value.ready) {
        const refusal = refusalOf(
            'target_region_not_ready',
            `region:${input.toRegion}`,
            target.value.detail ??
                `Target region '${input.toRegion}' has nodes but none are active and schedulable.`
        )
        push({
            key: 'target-region',
            status: 'failed',
            detail: refusal.reason,
            dependency: refusal.dependency,
            refusal,
        })
    } else {
        push({
            key: 'target-region',
            status: 'passed',
            detail:
                target.value.detail ??
                `Target region '${input.toRegion}' is available and ready (source: ${target.source}).`,
            dependency: null,
            refusal: null,
        })
    }

    const source = input.facts.sourcePrimary
    if (!source.available) {
        const refusal = refusalOf(
            'source_primary_facts_unavailable',
            source.dependency,
            source.reason
        )
        push({
            key: 'source-primary',
            status: 'blocked',
            detail: refusal.reason,
            dependency: refusal.dependency,
            refusal,
        })
    } else {
        push({
            key: 'source-primary',
            status: 'passed',
            detail:
                source.value.detail ??
                `Source region '${input.fromRegion}' primary alive=${String(source.value.alive)}, leaseHeld=${String(source.value.leaseHeld)} (source: ${source.source}).`,
            dependency: null,
            refusal: null,
        })
    }

    const quorum = input.facts.quorum
    if (!quorum.available) {
        const refusal = refusalOf(
            'quorum_facts_unavailable',
            quorum.dependency,
            quorum.reason
        )
        push({
            key: 'quorum-health',
            status: 'blocked',
            detail: refusal.reason,
            dependency: refusal.dependency,
            refusal,
        })
    } else if (!quorum.value.healthy) {
        const refusal = refusalOf(
            'quorum_unhealthy',
            'swarm-quorum',
            quorum.value.detail ??
                'Swarm manager quorum/control plane is not healthy.'
        )
        push({
            key: 'quorum-health',
            status: 'failed',
            detail: refusal.reason,
            dependency: refusal.dependency,
            refusal,
        })
    } else {
        push({
            key: 'quorum-health',
            status: 'passed',
            detail:
                quorum.value.detail ??
                `Swarm quorum healthy (managers: ${String(quorum.value.managerCount ?? 'unknown')}, source: ${quorum.source}).`,
            dependency: null,
            refusal: null,
        })
    }

    const replication = input.facts.replication
    if (!replication.available) {
        const refusal = refusalOf(
            'replication_facts_unavailable',
            replication.dependency,
            replication.reason
        )
        push({
            key: 'replication-lag',
            status: 'blocked',
            detail: refusal.reason,
            dependency: refusal.dependency,
            refusal,
        })
    } else if (!replication.value.dependentResourcesReady) {
        const refusal = refusalOf(
            'dependent_resources_not_ready',
            'dependent-resources',
            replication.value.detail ??
                'Dependent resources in the target region are not ready.'
        )
        push({
            key: 'replication-lag',
            status: 'failed',
            detail: refusal.reason,
            dependency: refusal.dependency,
            refusal,
        })
    } else if (replication.value.lagSeconds > input.maxReplicationLagSeconds) {
        const refusal = refusalOf(
            'replication_lag_exceeded',
            'replication-lag',
            `Replication lag ${String(replication.value.lagSeconds)}s exceeds the plan limit ${String(input.maxReplicationLagSeconds)}s.`
        )
        push({
            key: 'replication-lag',
            status: 'failed',
            detail: refusal.reason,
            dependency: refusal.dependency,
            refusal,
        })
    } else {
        push({
            key: 'replication-lag',
            status: 'passed',
            detail:
                replication.value.detail ??
                `Replication lag ${String(replication.value.lagSeconds)}s is within the ${String(input.maxReplicationLagSeconds)}s limit and dependent resources are ready (source: ${replication.source}).`,
            dependency: null,
            refusal: null,
        })
    }

    const failed = steps.find(
        (step) => step.status === 'failed' || step.status === 'blocked'
    )
    return {
        status: failed === undefined ? 'passed' : 'refused',
        checkedAt: input.checkedAt,
        steps,
        refusal: failed?.refusal ?? null,
    }
}

export function refusalFromError(
    error: unknown,
    fallback: { code: string; dependency: string; reason: string }
): FailoverRefusal {
    if (error !== null && typeof error === 'object') {
        const record = error as Record<string, unknown>
        if (
            typeof record.code === 'string' &&
            typeof record.dependency === 'string' &&
            typeof record.reason === 'string'
        ) {
            return {
                code: record.code,
                dependency: record.dependency,
                reason: record.reason,
                manualPath:
                    typeof record.manualPath === 'string'
                        ? record.manualPath
                        : FAILOVER_RUNBOOK,
            }
        }
        if (typeof record.publicMessage === 'function') {
            const message = (record.publicMessage as () => unknown)()
            if (typeof message === 'string' && message !== '') {
                return {
                    code: fallback.code,
                    dependency: fallback.dependency,
                    reason: message,
                    manualPath: FAILOVER_RUNBOOK,
                }
            }
        }
        if (typeof record.message === 'string' && record.message !== '') {
            return {
                code: fallback.code,
                dependency: fallback.dependency,
                reason: record.message,
                manualPath: FAILOVER_RUNBOOK,
            }
        }
    }
    return {
        code: fallback.code,
        dependency: fallback.dependency,
        reason: fallback.reason,
        manualPath: FAILOVER_RUNBOOK,
    }
}
