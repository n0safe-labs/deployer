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

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function textOf(value: unknown): string | null {
    if (typeof value !== 'string') return null
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : null
}

type FactEnvelope =
    | {
          readonly ok: true
          readonly available: true
          readonly source: string
          readonly value: Record<string, unknown>
      }
    | {
          readonly ok: true
          readonly available: false
          readonly source: string
          readonly dependency: string
          readonly reason: string
      }
    | { readonly ok: false; readonly refusal: FailoverRefusal }

function factEnvelopeOf(
    raw: unknown,
    code: string,
    fallbackDependency: string,
    label: string
): FactEnvelope {
    if (!isRecord(raw)) {
        return {
            ok: false,
            refusal: refusalOf(
                code,
                fallbackDependency,
                `The ${label} fact source is missing or malformed.`
            ),
        }
    }
    if (raw.available === false) {
        return {
            ok: true,
            available: false,
            source: textOf(raw.source) ?? 'unknown',
            dependency: textOf(raw.dependency) ?? fallbackDependency,
            reason:
                textOf(raw.reason) ??
                `The ${label} fact source is unavailable.`,
        }
    }
    if (raw.available !== true) {
        return {
            ok: false,
            refusal: refusalOf(
                code,
                fallbackDependency,
                `The ${label} fact source is malformed: availability flag is invalid.`
            ),
        }
    }
    if (!isRecord(raw.value)) {
        return {
            ok: false,
            refusal: refusalOf(
                code,
                fallbackDependency,
                `The ${label} fact source is malformed: value is missing.`
            ),
        }
    }
    return {
        ok: true,
        available: true,
        source: textOf(raw.source) ?? 'unknown',
        value: raw.value,
    }
}

type FactAssessment =
    | { readonly ok: true; readonly detail: string }
    | {
          readonly ok: false
          readonly status: 'failed' | 'blocked'
          readonly refusal: FailoverRefusal
      }

function malformedFact(
    code: string,
    dependency: string,
    label: string,
    field: string
): FactAssessment {
    return {
        ok: false,
        status: 'blocked',
        refusal: refusalOf(
            code,
            dependency,
            `The ${label} fact source is malformed: ${field} is invalid.`
        ),
    }
}

function assessTargetRegionFact(
    raw: unknown,
    toRegion: string,
    notReadyFallback: string
): FactAssessment {
    const envelope = factEnvelopeOf(
        raw,
        'target_region_facts_unavailable',
        'target-region-facts',
        'target-region'
    )
    if (!envelope.ok) {
        return { ok: false, status: 'blocked', refusal: envelope.refusal }
    }
    if (!envelope.available) {
        return {
            ok: false,
            status: 'blocked',
            refusal: refusalOf(
                'target_region_facts_unavailable',
                envelope.dependency,
                envelope.reason
            ),
        }
    }
    const value = envelope.value
    if (
        typeof value.available !== 'boolean' ||
        typeof value.ready !== 'boolean'
    ) {
        return malformedFact(
            'target_region_facts_unavailable',
            'target-region-facts',
            'target-region',
            'available/ready'
        )
    }
    const detail = textOf(value.detail)
    const regionDependency =
        toRegion === '' ? 'target-region' : `region:${toRegion}`
    if (!value.available) {
        return {
            ok: false,
            status: 'failed',
            refusal: refusalOf(
                'target_region_unavailable',
                regionDependency,
                detail ?? `Target region '${toRegion}' has no available nodes.`
            ),
        }
    }
    if (!value.ready) {
        return {
            ok: false,
            status: 'failed',
            refusal: refusalOf(
                'target_region_not_ready',
                regionDependency,
                detail ?? notReadyFallback
            ),
        }
    }
    return {
        ok: true,
        detail:
            detail ??
            `Target region '${toRegion}' is available and ready (source: ${envelope.source}).`,
    }
}

function assessSourcePrimaryFact(
    raw: unknown,
    fromRegion: string
): FactAssessment {
    const envelope = factEnvelopeOf(
        raw,
        'source_primary_facts_unavailable',
        'source-primary-facts',
        'source-primary'
    )
    if (!envelope.ok) {
        return { ok: false, status: 'blocked', refusal: envelope.refusal }
    }
    if (!envelope.available) {
        return {
            ok: false,
            status: 'blocked',
            refusal: refusalOf(
                'source_primary_facts_unavailable',
                envelope.dependency,
                envelope.reason
            ),
        }
    }
    const value = envelope.value
    if (
        typeof value.alive !== 'boolean' ||
        (value.leaseHeld !== null && typeof value.leaseHeld !== 'boolean')
    ) {
        return malformedFact(
            'source_primary_facts_unavailable',
            'source-primary-facts',
            'source-primary',
            'alive/leaseHeld'
        )
    }
    const detail = textOf(value.detail)
    return {
        ok: true,
        detail:
            detail ??
            `Source region '${fromRegion}' primary alive=${String(value.alive)}, leaseHeld=${String(value.leaseHeld)} (source: ${envelope.source}).`,
    }
}

function assessQuorumFact(
    raw: unknown,
    unhealthyFallback: string
): FactAssessment {
    const envelope = factEnvelopeOf(
        raw,
        'quorum_facts_unavailable',
        'quorum-facts',
        'quorum'
    )
    if (!envelope.ok) {
        return { ok: false, status: 'blocked', refusal: envelope.refusal }
    }
    if (!envelope.available) {
        return {
            ok: false,
            status: 'blocked',
            refusal: refusalOf(
                'quorum_facts_unavailable',
                envelope.dependency,
                envelope.reason
            ),
        }
    }
    const value = envelope.value
    const managerCount = value.managerCount
    if (
        typeof value.healthy !== 'boolean' ||
        !(
            managerCount === null ||
            (typeof managerCount === 'number' &&
                Number.isFinite(managerCount) &&
                Number.isInteger(managerCount) &&
                managerCount >= 0)
        )
    ) {
        return malformedFact(
            'quorum_facts_unavailable',
            'quorum-facts',
            'quorum',
            'healthy/managerCount'
        )
    }
    const detail = textOf(value.detail)
    if (!value.healthy) {
        return {
            ok: false,
            status: 'failed',
            refusal: refusalOf(
                'quorum_unhealthy',
                'swarm-quorum',
                detail ?? unhealthyFallback
            ),
        }
    }
    return {
        ok: true,
        detail:
            detail ??
            `Swarm quorum healthy (managers: ${String(managerCount ?? 'unknown')}, source: ${envelope.source}).`,
    }
}

function assessReplicationFact(
    raw: unknown,
    maxReplicationLagSeconds: number | undefined
): FactAssessment {
    const envelope = factEnvelopeOf(
        raw,
        'replication_facts_unavailable',
        'replication-facts',
        'replication'
    )
    if (!envelope.ok) {
        return { ok: false, status: 'blocked', refusal: envelope.refusal }
    }
    if (!envelope.available) {
        return {
            ok: false,
            status: 'blocked',
            refusal: refusalOf(
                'replication_facts_unavailable',
                envelope.dependency,
                envelope.reason
            ),
        }
    }
    const value = envelope.value
    if (
        typeof value.dependentResourcesReady !== 'boolean' ||
        typeof value.lagSeconds !== 'number' ||
        !Number.isFinite(value.lagSeconds) ||
        value.lagSeconds < 0
    ) {
        return malformedFact(
            'replication_facts_unavailable',
            'replication-facts',
            'replication',
            'lagSeconds/dependentResourcesReady'
        )
    }
    if (
        maxReplicationLagSeconds !== undefined &&
        (typeof maxReplicationLagSeconds !== 'number' ||
            !Number.isFinite(maxReplicationLagSeconds) ||
            maxReplicationLagSeconds < 0)
    ) {
        return {
            ok: false,
            status: 'blocked',
            refusal: refusalOf(
                'replication_lag_limit_invalid',
                'replication-lag',
                'The failover replication lag limit is invalid.'
            ),
        }
    }
    const detail = textOf(value.detail)
    if (!value.dependentResourcesReady) {
        return {
            ok: false,
            status: 'failed',
            refusal: refusalOf(
                'dependent_resources_not_ready',
                'dependent-resources',
                detail ??
                    'Dependent resources in the target region are not ready.'
            ),
        }
    }
    if (
        maxReplicationLagSeconds !== undefined &&
        value.lagSeconds > maxReplicationLagSeconds
    ) {
        return {
            ok: false,
            status: 'failed',
            refusal: refusalOf(
                'replication_lag_exceeded',
                'replication-lag',
                `Replication lag ${String(value.lagSeconds)}s exceeds the plan limit ${String(maxReplicationLagSeconds)}s.`
            ),
        }
    }
    return {
        ok: true,
        detail:
            detail ??
            `Replication lag ${String(value.lagSeconds)}s${
                maxReplicationLagSeconds === undefined
                    ? ''
                    : ` is within the ${String(maxReplicationLagSeconds)}s limit`
            } and dependent resources are ready (source: ${envelope.source}).`,
    }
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
    const record: Record<string, unknown> = isRecord(facts) ? facts : {}
    const target = assessTargetRegionFact(
        readProperty(record, 'targetRegion'),
        toRegion,
        `Target region '${toRegion}' is not ready.`
    )
    if (!target.ok) return target.refusal
    const source = assessSourcePrimaryFact(
        readProperty(record, 'sourcePrimary'),
        fromRegion
    )
    if (!source.ok) return source.refusal
    const quorum = assessQuorumFact(
        readProperty(record, 'quorum'),
        `Swarm manager quorum/control plane for '${fromRegion}' is not healthy.`
    )
    if (!quorum.ok) return quorum.refusal
    const replication = assessReplicationFact(
        readProperty(record, 'replication'),
        maxReplicationLagSeconds
    )
    if (!replication.ok) return replication.refusal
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
    } else {
        const rawSwitch: unknown = input.switchAvailability
        if (
            isRecord(rawSwitch) &&
            rawSwitch.available === true &&
            textOf(rawSwitch.dependency) !== null
        ) {
            const dependency = textOf(rawSwitch.dependency) ?? ''
            push({
                key: 'dns-switch',
                status: 'passed',
                detail:
                    textOf(rawSwitch.detail) ??
                    `Traffic switch capability '${dependency}' is available.`,
                dependency,
                refusal: null,
            })
        } else {
            const unavailable = isRecord(rawSwitch) ? rawSwitch : {}
            const refusal = refusalOf(
                textOf(unavailable.code) ??
                    FAILOVER_DNS_SWITCH_UNAVAILABLE_CODE,
                textOf(unavailable.dependency) ??
                    FAILOVER_DNS_SWITCH_DEPENDENCY,
                textOf(unavailable.reason) ??
                    (rawSwitch === null || rawSwitch === undefined
                        ? 'No real global DNS/entry traffic switch capability is configured.'
                        : 'The DNS/entry traffic switch availability response is malformed.'),
                textOf(unavailable.manualPath) ??
                    FAILOVER_DNS_SWITCH_MANUAL_PATH
            )
            push({
                key: 'dns-switch',
                status: 'blocked',
                detail: refusal.reason,
                dependency: refusal.dependency,
                refusal,
            })
        }
    }

    const factsRecord: Record<string, unknown> = isRecord(input.facts)
        ? input.facts
        : {}
    const pushAssessment = (key: string, assessment: FactAssessment): void => {
        if (assessment.ok) {
            push({
                key,
                status: 'passed',
                detail: assessment.detail,
                dependency: null,
                refusal: null,
            })
            return
        }
        push({
            key,
            status: assessment.status,
            detail: assessment.refusal.reason,
            dependency: assessment.refusal.dependency,
            refusal: assessment.refusal,
        })
    }

    pushAssessment(
        'target-region',
        assessTargetRegionFact(
            readProperty(factsRecord, 'targetRegion'),
            input.toRegion,
            `Target region '${input.toRegion}' has nodes but none are active and schedulable.`
        )
    )
    pushAssessment(
        'source-primary',
        assessSourcePrimaryFact(
            readProperty(factsRecord, 'sourcePrimary'),
            input.fromRegion
        )
    )
    pushAssessment(
        'quorum-health',
        assessQuorumFact(
            readProperty(factsRecord, 'quorum'),
            'Swarm manager quorum/control plane is not healthy.'
        )
    )
    pushAssessment(
        'replication-lag',
        assessReplicationFact(
            readProperty(factsRecord, 'replication'),
            input.maxReplicationLagSeconds
        )
    )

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

function readProperty(record: Record<string, unknown>, key: string): unknown {
    try {
        return record[key]
    } catch {
        return undefined
    }
}

export function refusalFromError(
    error: unknown,
    fallback: { code: string; dependency: string; reason: string }
): FailoverRefusal {
    const fallbackCode = textOf(fallback.code) ?? 'failover_refused'
    const fallbackDependency =
        textOf(fallback.dependency) ?? 'failover-execution'
    const fallbackReason =
        textOf(fallback.reason) ?? 'The failover capability refused.'
    try {
        if (error !== null && typeof error === 'object') {
            const record = error as Record<string, unknown>
            const code = textOf(readProperty(record, 'code'))
            const dependency = textOf(readProperty(record, 'dependency'))
            const reason = textOf(readProperty(record, 'reason'))
            if (code !== null && dependency !== null && reason !== null) {
                return {
                    code,
                    dependency,
                    reason,
                    manualPath:
                        textOf(readProperty(record, 'manualPath')) ??
                        FAILOVER_RUNBOOK,
                }
            }
            const publicMessage = readProperty(record, 'publicMessage')
            if (typeof publicMessage === 'function') {
                let message: unknown
                try {
                    message = (publicMessage as () => unknown).call(error)
                } catch {
                    message = undefined
                }
                const publicText = textOf(message)
                if (publicText !== null) {
                    return {
                        code: fallbackCode,
                        dependency: fallbackDependency,
                        reason: publicText,
                        manualPath: FAILOVER_RUNBOOK,
                    }
                }
            }
            const plainMessage = textOf(readProperty(record, 'message'))
            if (plainMessage !== null) {
                return {
                    code: fallbackCode,
                    dependency: fallbackDependency,
                    reason: plainMessage,
                    manualPath: FAILOVER_RUNBOOK,
                }
            }
        }
        const stringMessage = textOf(error)
        if (stringMessage !== null) {
            return {
                code: fallbackCode,
                dependency: fallbackDependency,
                reason: stringMessage,
                manualPath: FAILOVER_RUNBOOK,
            }
        }
    } catch {
        // A hostile/corrupt error object is mapped to the safe fallback below.
    }
    return {
        code: fallbackCode,
        dependency: fallbackDependency,
        reason: fallbackReason,
        manualPath: FAILOVER_RUNBOOK,
    }
}
