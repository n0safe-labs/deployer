/**
 * D01 Feature 2 — the ONE guardrail evaluation behind replica scale.
 *
 * `preview` (deployment-scale-preview.service.ts) and the real `scale` path
 * (deployment-scale.service.ts) both gather the same facts and both call
 * `evaluateScaleGuardrails`. Preview is that evaluation without the docker
 * write; apply throws the refusal this evaluation names. There is no second
 * logic path: a preview that says "allowed" is a scale that will not be
 * refused by these guardrails, and vice versa.
 *
 * Everything here is pure and framework-free (no contract import, no Effect,
 * no engine): facts in, verdict out. Data that was not actually read from the
 * engine is `null` with a stated reason, never a fabricated number.
 */
import { isRecord } from '@n0safe-labs/type-guards'

import { autoscalingPolicySchema } from '@deployer/contracts-entities'

import {
    isServiceDraft,
    SERVICE_DRAFT_REASON,
} from '../../rules/service-draft.guard'

import type { QuotaViolation } from '../../../metering/quota.policy'

export type ScaleRefusalCode =
    | 'service_draft'
    | 'no_successful_deployment'
    | 'non_swarm_service'
    | 'environment_paused'
    | 'quota_exceeded'
    | 'below_environment_minimum'
    | 'above_environment_maximum'
    | 'above_autoscale_ceiling'
    | 'scale_to_zero_not_declared'
    | 'capacity_exceeded'

export type ScaleToZeroSource =
    'autoscaling-min-replicas-zero' | 'auto-sleep' | 'none'

export type ScaleToZeroDeclaration = {
    readonly allowed: boolean
    readonly source: ScaleToZeroSource
    readonly reason: string
}

export type ScaleCapacityFacts = {
    /** Eligible (not drained/paused) swarm nodes, or null when the engine did not list nodes. */
    readonly eligibleNodeCount: number | null
    readonly totalCpuNanoCpus: number | null
    readonly totalMemoryBytes: number | null
    /** Limits other swarm services reserve at their current replica counts; null per dimension when any such service's limits are unknown. */
    readonly reservedOtherCpuNanoCpus: number | null
    readonly reservedOtherMemoryBytes: number | null
    readonly perReplicaCpuNanoCpus: number | null
    readonly perReplicaMemoryBytes: number | null
    /** Why a dimension (or both) is unknown; null when every gathered dimension is known. */
    readonly unknownReason: string | null
}

export type ScaleCapacityReport = {
    readonly status: 'known' | 'unknown'
    readonly fits: boolean | null
    readonly reason: string
    readonly eligibleNodeCount: number | null
    readonly totalCpuNanoCpus: number | null
    readonly projectedCpuNanoCpus: number | null
    readonly totalMemoryBytes: number | null
    readonly projectedMemoryBytes: number | null
}

export type ScaleGuardrailFacts = {
    readonly serviceId: string
    readonly targetReplicas: number
    readonly serviceName: string | null
    /** The service's lifecycle state; absent/null on legacy fakes means not draft. */
    readonly serviceState?: string | null
    readonly structuralRefusal: {
        readonly code: 'no_successful_deployment' | 'non_swarm_service'
        readonly reason: string
    } | null
    readonly currentReplicas: number | null
    readonly currentReplicasReason: string | null
    readonly environment: string | null
    /** E03: the target environment's `isActive`, or null when it could not be read (unknown is NOT paused). */
    readonly environmentActive: boolean | null
    /** Why the pause state is unknown; null when it was read (active or paused). */
    readonly environmentActiveReason: string | null
    readonly environmentMinReplicas: number | null
    readonly environmentMaxReplicas: number | null
    readonly environmentBoundsReason: string | null
    readonly autoscalingMinReplicas: number | null
    readonly autoscalingMaxReplicas: number | null
    /** Why there is no autoscaling ceiling; null when a ceiling was read. */
    readonly autoscalingReason: string | null
    readonly quotaLimitReplicas: number | null
    readonly quotaViolation: QuotaViolation | null
    /** Why the quota verdict is as it is when there is no violation (no quota configured, or no seed to read one from). */
    readonly quotaReason: string | null
    readonly scaleToZero: ScaleToZeroDeclaration
    readonly capacity: ScaleCapacityFacts
}

/**
 * The preview verdict. The contract schema in
 * `packages/contracts/runtime/modules/deployment/scale.ts` mirrors this shape
 * field for field; this local type is what the runtime service returns before
 * the contract file is wired into the router.
 */
export type DeploymentScalePreviewResult = {
    readonly serviceId: string
    readonly serviceName: string | null
    readonly currentReplicas: number | null
    readonly currentReplicasReason: string | null
    readonly targetReplicas: number
    readonly environment: string | null
    /** E03: false is the paused refusal below; null is unknown (not paused), with the reason named. */
    readonly environmentActive: boolean | null
    readonly environmentActiveReason: string | null
    readonly environmentMinReplicas: number | null
    readonly environmentMaxReplicas: number | null
    readonly environmentBoundsReason: string | null
    readonly autoscalingMinReplicas: number | null
    readonly autoscalingCeiling: number | null
    readonly autoscalingReason: string | null
    readonly quotaLimitReplicas: number | null
    readonly quotaAllowed: boolean
    readonly quotaReason: string | null
    readonly capacity: ScaleCapacityReport
    readonly scaleToZeroAllowed: boolean
    readonly scaleToZeroSource: ScaleToZeroSource
    readonly scaleToZeroReason: string
    readonly allowed: boolean
    readonly refusalCode: ScaleRefusalCode | null
    readonly refusalReason: string | null
}

function positiveFiniteNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) && value > 0
        ? value
        : null
}

/**
 * The service's declared autoscaling bounds, read from the same place the
 * autoscaler reads them (`builderConfig.autoscaling` on the service row,
 * parsed by the one `autoscalingPolicySchema`). An absent policy is "no
 * ceiling"; a present-but-unparseable policy is named as such rather than
 * silently treated as absent.
 */
export function resolveAutoscalingForScale(builderConfig: unknown): {
    readonly minReplicas: number | null
    readonly maxReplicas: number | null
    readonly reason: string | null
} {
    const config = isRecord(builderConfig) ? builderConfig : null
    const parsed = autoscalingPolicySchema.safeParse(config?.autoscaling)
    if (parsed.success) {
        return {
            minReplicas: parsed.data.minReplicas,
            maxReplicas: parsed.data.maxReplicas,
            reason: null,
        }
    }
    if (config !== null && 'autoscaling' in config) {
        return {
            minReplicas: null,
            maxReplicas: null,
            reason:
                'The service declares an autoscaling policy ' +
                '(builderConfig.autoscaling) but it does not parse, so no ' +
                'autoscaling ceiling can be read from it.',
        }
    }
    return {
        minReplicas: null,
        maxReplicas: null,
        reason:
            'No autoscaling policy is declared on this service ' +
            '(builderConfig.autoscaling is absent); there is no autoscaling ceiling.',
    }
}

/**
 * Whether this service declares that it may run at zero replicas. Two real
 * declaration sources exist in the codebase, and either one counts:
 *
 *  1. an autoscaling policy whose floor is `minReplicas: 0` — the autoscaler
 *     itself is allowed to take the service to zero, so an operator may too;
 *  2. an enabled auto-sleep policy that applies to this environment
 *     (`builderConfig.autoSleep`, with the `environmentAutoSleep` override
 *     winning field by field, exactly as the deploy-time resolver merges
 *     them): `applyTo: 'all'` covers every environment, and the platform
 *     default scope `previews` covers a preview environment.
 *
 * Absent both, scaling to zero is refused and the refusal names the missing
 * declarations. An environment override with `enabled: false` keeps the
 * workload warm and is named as such.
 */
export function resolveScaleToZeroDeclaration(
    builderConfig: unknown,
    environment: string | null
): ScaleToZeroDeclaration {
    const config = isRecord(builderConfig) ? builderConfig : null
    const autoscaling = resolveAutoscalingForScale(builderConfig)
    if (autoscaling.minReplicas === 0) {
        return {
            allowed: true,
            source: 'autoscaling-min-replicas-zero',
            reason:
                'This service declares scale-to-zero in its autoscaling ' +
                'policy (builderConfig.autoscaling.minReplicas is 0).',
        }
    }

    const base = isRecord(config?.autoSleep) ? config.autoSleep : null
    const overrides = isRecord(config?.environmentAutoSleep)
        ? config.environmentAutoSleep
        : null
    const override =
        environment !== null && isRecord(overrides?.[environment])
            ? overrides[environment]
            : null
    const merged: Record<string, unknown> = {
        ...(base ?? {}),
        ...(override ?? {}),
    }
    const declared = Object.keys(merged).length > 0
    const enabledExplicitlyOff = merged.enabled === false
    const applyTo =
        merged.applyTo === 'all' || merged.applyTo === 'previews'
            ? merged.applyTo
            : undefined
    const autoSleepAllows =
        declared &&
        !enabledExplicitlyOff &&
        (applyTo === 'all' || environment === 'preview')
    if (autoSleepAllows) {
        return {
            allowed: true,
            source: 'auto-sleep',
            reason:
                applyTo === 'all'
                    ? 'This service declares scale-to-zero in its auto-sleep ' +
                      "policy (builderConfig.autoSleep.applyTo is 'all')."
                    : 'This service declares scale-to-zero for previews in ' +
                      'its auto-sleep policy (builderConfig.autoSleep).',
        }
    }

    const environmentLabel = environment ?? 'unknown'
    return {
        allowed: false,
        source: 'none',
        reason:
            'Scaling to zero is not declared for this service: there is no ' +
            'autoscaling policy with minReplicas 0 ' +
            '(builderConfig.autoscaling) and no enabled auto-sleep policy ' +
            `applying to environment '${environmentLabel}' ` +
            '(builderConfig.autoSleep / environmentAutoSleep)' +
            (enabledExplicitlyOff
                ? ', and auto-sleep is explicitly disabled here'
                : '') +
            '. Declare one of those, or scale to at least the environment minimum.',
    }
}

/** Per-task cpu/memory limits from an inspected swarm service summary, or null per dimension when the engine reports none. */
export function taskResourceLimits(summary: unknown): {
    readonly cpuNanoCpus: number | null
    readonly memoryBytes: number | null
} {
    const spec =
        isRecord(summary) && isRecord(summary.Spec) ? summary.Spec : null
    const taskTemplate =
        spec !== null && isRecord(spec.TaskTemplate) ? spec.TaskTemplate : null
    const resources =
        taskTemplate !== null && isRecord(taskTemplate.Resources)
            ? taskTemplate.Resources
            : null
    const limits = isRecord(resources?.Limits) ? resources.Limits : null
    return {
        cpuNanoCpus:
            limits === null ? null : positiveFiniteNumber(limits.NanoCPUs),
        memoryBytes:
            limits === null ? null : positiveFiniteNumber(limits.MemoryBytes),
    }
}

/** The desired replica count from an inspected swarm service summary; null with a reason when the engine reports none. */
export function swarmReplicatedReplicas(summary: unknown): {
    readonly replicas: number | null
    readonly reason: string | null
} {
    const spec =
        isRecord(summary) && isRecord(summary.Spec) ? summary.Spec : null
    const mode = spec !== null && isRecord(spec.Mode) ? spec.Mode : null
    if (mode === null) {
        return {
            replicas: null,
            reason: 'The engine reports no Mode for this service, so no desired replica count is known.',
        }
    }
    if ('Global' in mode) {
        return {
            replicas: null,
            reason: 'This is a global-mode swarm service; it has no desired replica count to scale.',
        }
    }
    const replicated = isRecord(mode.Replicated) ? mode.Replicated : null
    const replicas = replicated?.Replicas
    if (
        typeof replicas === 'number' &&
        Number.isInteger(replicas) &&
        replicas >= 0
    ) {
        return { replicas, reason: null }
    }
    return {
        replicas: null,
        reason:
            'The engine reports no desired replica count ' +
            '(Spec.Mode.Replicated.Replicas is unset).',
    }
}

/**
 * Eligible-node totals from `swarmNodes.list()` summaries. Drained and paused
 * nodes cannot take new tasks and are excluded; a total is null (with the
 * missing-resource node named in the reason) when any eligible node does not
 * report that resource.
 */
export function nodeCapacityTotals(summaries: readonly unknown[]): {
    readonly eligibleNodeCount: number
    readonly totalCpuNanoCpus: number | null
    readonly totalMemoryBytes: number | null
    readonly unknownReasons: readonly string[]
} {
    let eligibleNodeCount = 0
    let totalCpuNanoCpus = 0
    let totalMemoryBytes = 0
    let cpuKnown = true
    let memoryKnown = true
    const unknownReasons: string[] = []
    for (const summary of summaries) {
        if (!isRecord(summary)) continue
        const spec = isRecord(summary.Spec) ? summary.Spec : null
        const availability =
            typeof spec?.Availability === 'string' ? spec.Availability : null
        if (availability === 'drain' || availability === 'pause') continue
        eligibleNodeCount += 1
        const description = isRecord(summary.Description)
            ? summary.Description
            : null
        const resources = isRecord(description?.Resources)
            ? description.Resources
            : null
        const cpu = positiveFiniteNumber(resources?.NanoCPUs)
        const memory = positiveFiniteNumber(resources?.MemoryBytes)
        const label =
            typeof summary.ID === 'string' ? summary.ID : 'an eligible node'
        if (cpu === null) {
            cpuKnown = false
            unknownReasons.push(`node ${label} reports no NanoCPUs`)
        } else {
            totalCpuNanoCpus += cpu
        }
        if (memory === null) {
            memoryKnown = false
            unknownReasons.push(`node ${label} reports no MemoryBytes`)
        } else {
            totalMemoryBytes += memory
        }
    }
    return {
        eligibleNodeCount,
        totalCpuNanoCpus: cpuKnown ? totalCpuNanoCpus : null,
        totalMemoryBytes: memoryKnown ? totalMemoryBytes : null,
        unknownReasons,
    }
}

/**
 * What every OTHER swarm service reserves at its current desired count,
 * from `swarmServices.list()`. A dimension is null (never a partial sum
 * presented as fact) when any other service running above zero does not
 * report that dimension's per-task limit, or is global-mode.
 */
export function reservedCapacityFromServices(
    summaries: readonly unknown[],
    target: { readonly id: string | null; readonly name: string | null }
): {
    readonly cpuNanoCpus: number | null
    readonly memoryBytes: number | null
    readonly unknownReasons: readonly string[]
} {
    let cpuNanoCpus = 0
    let memoryBytes = 0
    let cpuKnown = true
    let memoryKnown = true
    const unknownReasons: string[] = []
    for (const summary of summaries) {
        if (!isRecord(summary)) continue
        const id = typeof summary.ID === 'string' ? summary.ID : null
        const spec = isRecord(summary.Spec) ? summary.Spec : null
        const name =
            typeof spec?.Name === 'string' && spec.Name !== ''
                ? spec.Name
                : null
        if (
            (target.id !== null && id === target.id) ||
            (target.name !== null && name === target.name)
        ) {
            continue
        }
        const label = name ?? id ?? 'an unnamed swarm service'
        const mode = isRecord(spec?.Mode) ? spec.Mode : null
        if (mode !== null && 'Global' in mode) {
            cpuKnown = false
            memoryKnown = false
            unknownReasons.push(
                `global-mode service '${label}' has no replica count to reserve against`
            )
            continue
        }
        const replicated = swarmReplicatedReplicas(summary)
        if (replicated.replicas === null || replicated.replicas === 0) {
            if (replicated.replicas === null) {
                cpuKnown = false
                memoryKnown = false
                unknownReasons.push(
                    `service '${label}': ${replicated.reason ?? 'desired replica count unknown'}`
                )
            }
            continue
        }
        const limits = taskResourceLimits(summary)
        if (limits.cpuNanoCpus === null) {
            cpuKnown = false
            unknownReasons.push(
                `service '${label}' reports no per-task NanoCPUs limit`
            )
        } else {
            cpuNanoCpus += replicated.replicas * limits.cpuNanoCpus
        }
        if (limits.memoryBytes === null) {
            memoryKnown = false
            unknownReasons.push(
                `service '${label}' reports no per-task MemoryBytes limit`
            )
        } else {
            memoryBytes += replicated.replicas * limits.memoryBytes
        }
    }
    return {
        cpuNanoCpus: cpuKnown ? cpuNanoCpus : null,
        memoryBytes: memoryKnown ? memoryBytes : null,
        unknownReasons,
    }
}

/**
 * Projected cluster load at the target count vs eligible-node totals.
 * Known only per dimension actually gathered end-to-end (node totals, other
 * services' reservations and this service's per-replica limits); anything
 * missing makes that dimension unknown and the overall verdict unknown,
 * never a guessed fit.
 */
export function evaluateCapacity(
    facts: ScaleCapacityFacts,
    targetReplicas: number
): ScaleCapacityReport {
    const cpuKnown =
        facts.totalCpuNanoCpus !== null &&
        facts.reservedOtherCpuNanoCpus !== null &&
        facts.perReplicaCpuNanoCpus !== null
    const memoryKnown =
        facts.totalMemoryBytes !== null &&
        facts.reservedOtherMemoryBytes !== null &&
        facts.perReplicaMemoryBytes !== null
    const projectedCpuNanoCpus = cpuKnown
        ? facts.reservedOtherCpuNanoCpus +
          targetReplicas * facts.perReplicaCpuNanoCpus
        : null
    const projectedMemoryBytes = memoryKnown
        ? facts.reservedOtherMemoryBytes +
          targetReplicas * facts.perReplicaMemoryBytes
        : null
    const cpuFits =
        cpuKnown &&
        projectedCpuNanoCpus !== null &&
        projectedCpuNanoCpus <= facts.totalCpuNanoCpus
    const memoryFits =
        memoryKnown &&
        projectedMemoryBytes !== null &&
        projectedMemoryBytes <= facts.totalMemoryBytes

    if (!cpuKnown && !memoryKnown) {
        return {
            status: 'unknown',
            fits: null,
            reason:
                'Node capacity cannot be evaluated from engine data: ' +
                (facts.unknownReason ??
                    "the engine did not report node totals, other services' reservations and per-replica limits."),
            eligibleNodeCount: facts.eligibleNodeCount,
            totalCpuNanoCpus: facts.totalCpuNanoCpus,
            projectedCpuNanoCpus,
            totalMemoryBytes: facts.totalMemoryBytes,
            projectedMemoryBytes,
        }
    }
    if (cpuKnown && !cpuFits) {
        return {
            status: 'known',
            fits: false,
            reason:
                `Scaling to ${String(targetReplicas)} replica(s) needs ` +
                `${String(projectedCpuNanoCpus)} nanoCPUs projected across ` +
                `the cluster, above the ${String(facts.totalCpuNanoCpus)} ` +
                'nanoCPUs eligible nodes report in total.',
            eligibleNodeCount: facts.eligibleNodeCount,
            totalCpuNanoCpus: facts.totalCpuNanoCpus,
            projectedCpuNanoCpus,
            totalMemoryBytes: facts.totalMemoryBytes,
            projectedMemoryBytes,
        }
    }
    if (memoryKnown && !memoryFits) {
        return {
            status: 'known',
            fits: false,
            reason:
                `Scaling to ${String(targetReplicas)} replica(s) needs ` +
                `${String(projectedMemoryBytes)} bytes of memory projected ` +
                `across the cluster, above the ${String(facts.totalMemoryBytes)} ` +
                'bytes eligible nodes report in total.',
            eligibleNodeCount: facts.eligibleNodeCount,
            totalCpuNanoCpus: facts.totalCpuNanoCpus,
            projectedCpuNanoCpus,
            totalMemoryBytes: facts.totalMemoryBytes,
            projectedMemoryBytes,
        }
    }
    const unknownDimensions: string[] = []
    if (!cpuKnown) unknownDimensions.push('cpu')
    if (!memoryKnown) unknownDimensions.push('memory')
    return {
        status: 'known',
        fits: true,
        reason:
            unknownDimensions.length === 0
                ? 'Projected load at the target count fits within the ' +
                  'cpu and memory eligible nodes report.'
                : `Projected load fits on the dimensions the engine reported; ` +
                  `${unknownDimensions.join(' and ')} headroom is unknown` +
                  (facts.unknownReason !== null
                      ? ` (${facts.unknownReason})`
                      : '.'),
        eligibleNodeCount: facts.eligibleNodeCount,
        totalCpuNanoCpus: facts.totalCpuNanoCpus,
        projectedCpuNanoCpus,
        totalMemoryBytes: facts.totalMemoryBytes,
        projectedMemoryBytes,
    }
}

/**
 * The shared verdict. Refusal precedence is fixed so preview and apply name
 * the same first reason: structural (no successful deployment / non-swarm),
 * then E03 environment pause (a paused environment refuses every scale,
 * before any replica-bound rule is consulted), then project quota (the
 * pre-existing "quota names the operator's cap first" rule), then the
 * environment range (DEPLOY-060), then the autoscaling ceiling, then an
 * undeclared scale-to-zero, then known capacity headroom.
 */
export function evaluateScaleGuardrails(
    facts: ScaleGuardrailFacts
): DeploymentScalePreviewResult {
    const capacity = evaluateCapacity(facts.capacity, facts.targetReplicas)
    const base = {
        serviceId: facts.serviceId,
        serviceName: facts.serviceName,
        currentReplicas: facts.currentReplicas,
        currentReplicasReason: facts.currentReplicasReason,
        targetReplicas: facts.targetReplicas,
        environment: facts.environment,
        environmentActive: facts.environmentActive ?? null,
        environmentActiveReason: facts.environmentActiveReason ?? null,
        environmentMinReplicas: facts.environmentMinReplicas,
        environmentMaxReplicas: facts.environmentMaxReplicas,
        environmentBoundsReason: facts.environmentBoundsReason,
        autoscalingMinReplicas: facts.autoscalingMinReplicas,
        autoscalingCeiling: facts.autoscalingMaxReplicas,
        autoscalingReason: facts.autoscalingReason,
        quotaLimitReplicas: facts.quotaLimitReplicas,
        quotaAllowed: facts.quotaViolation === null,
        quotaReason: facts.quotaViolation?.reason ?? facts.quotaReason,
        capacity,
        scaleToZeroAllowed: facts.scaleToZero.allowed,
        scaleToZeroSource: facts.scaleToZero.source,
        scaleToZeroReason: facts.scaleToZero.reason,
    }

    if (isServiceDraft(facts.serviceState)) {
        return {
            ...base,
            allowed: false,
            refusalCode: 'service_draft',
            refusalReason: SERVICE_DRAFT_REASON,
        }
    }
    if (facts.structuralRefusal !== null) {
        return {
            ...base,
            allowed: false,
            refusalCode: facts.structuralRefusal.code,
            refusalReason: facts.structuralRefusal.reason,
        }
    }
    if (facts.environmentActive === false) {
        const pausedName = facts.environment ?? 'unknown'
        return {
            ...base,
            allowed: false,
            refusalCode: 'environment_paused',
            refusalReason: `Environment '${pausedName}' is paused (environment_paused); resume it before changing replicas.`,
        }
    }
    if (facts.quotaViolation !== null) {
        return {
            ...base,
            allowed: false,
            refusalCode: 'quota_exceeded',
            refusalReason: facts.quotaViolation.reason,
        }
    }
    const environmentLabel =
        facts.environment !== null
            ? ` for environment '${facts.environment}'`
            : ''
    if (
        facts.environmentMinReplicas !== null &&
        facts.targetReplicas < facts.environmentMinReplicas
    ) {
        return {
            ...base,
            allowed: false,
            refusalCode: 'below_environment_minimum',
            refusalReason:
                `Replica count ${String(facts.targetReplicas)} is outside the allowed range ` +
                `${String(facts.environmentMinReplicas)}–${String(facts.environmentMaxReplicas)}${environmentLabel}`,
        }
    }
    if (
        facts.environmentMaxReplicas !== null &&
        facts.targetReplicas > facts.environmentMaxReplicas
    ) {
        return {
            ...base,
            allowed: false,
            refusalCode: 'above_environment_maximum',
            refusalReason:
                `Replica count ${String(facts.targetReplicas)} is outside the allowed range ` +
                `${String(facts.environmentMinReplicas)}–${String(facts.environmentMaxReplicas)}${environmentLabel}`,
        }
    }
    if (
        facts.autoscalingMaxReplicas !== null &&
        facts.targetReplicas > facts.autoscalingMaxReplicas
    ) {
        return {
            ...base,
            allowed: false,
            refusalCode: 'above_autoscale_ceiling',
            refusalReason:
                `Replica count ${String(facts.targetReplicas)} is above the autoscaling ceiling of ` +
                `${String(facts.autoscalingMaxReplicas)} replica(s) declared by this service's ` +
                'autoscaling policy (builderConfig.autoscaling.maxReplicas). ' +
                'Lower the count or raise the policy maximum.',
        }
    }
    if (facts.targetReplicas === 0 && !facts.scaleToZero.allowed) {
        return {
            ...base,
            allowed: false,
            refusalCode: 'scale_to_zero_not_declared',
            refusalReason: facts.scaleToZero.reason,
        }
    }
    if (capacity.status === 'known' && capacity.fits === false) {
        return {
            ...base,
            allowed: false,
            refusalCode: 'capacity_exceeded',
            refusalReason: capacity.reason,
        }
    }
    return { ...base, allowed: true, refusalCode: null, refusalReason: null }
}
