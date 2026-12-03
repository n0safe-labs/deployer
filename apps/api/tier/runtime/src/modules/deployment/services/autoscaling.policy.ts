import type { AutoscalingPolicy } from '@deployer/contracts-entities'

/**
 * The workload engines autoscaling can meet. Only `swarm` has an honest
 * "desired replica count" the platform can move; the rest store the policy but
 * must report it unsupported rather than quietly do nothing.
 */
export type AutoscalingEngine =
    'swarm' | 'docker' | 'compose' | 'static' | 'unsupported'

export type AutoscalingMetrics = {
    /** Average task CPU, as a percentage of one core. */
    readonly cpuPercent: number | null
    /** Average task memory, as a percentage of the task limit. */
    readonly memoryPercent: number | null
    /** Running tasks that produced a sample. */
    readonly sampleCount: number
}

export type AutoscalingDecision =
    | {
          readonly action: 'scale'
          readonly direction: 'up' | 'down'
          readonly desiredReplicas: number
          readonly reason: string
      }
    | {
          readonly action: 'hold'
          readonly desiredReplicas: number
          readonly reason: string
      }
    | {
          readonly action: 'unsupported'
          readonly reason: string
      }

/** One task below this share of its target counts as spare capacity. */
export const SCALE_DOWN_UTILIZATION_RATIO = 0.5

/** The sealed runner kind → the engine the autoscaler can meet. */
export function autoscalingEngineForRunner(
    runner: string | null | undefined
): AutoscalingEngine {
    switch (runner) {
        case 'swarm':
            return 'swarm'
        case 'docker':
        case 'dockerfile':
        case 'nixpacks':
        case 'buildpack':
        case 'railpack':
            return 'docker'
        case 'docker_compose':
            return 'compose'
        case 'static':
            return 'static'
        default:
            return 'unsupported'
    }
}

function finiteNumber(value: number | null): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * The pure scaling decision. It is deliberately conservative:
 *
 *  - an unsupported engine is a stated refusal, never an empty pass;
 *  - a cooldown blocks any change, so one spike cannot flap the service;
 *  - missing metrics hold instead of treating a missing sample as zero;
 *  - scale up needs a configured target at or above its threshold, scale down
 *    needs every configured target at or below half of it (hysteresis);
 *  - the desired count is always clamped into `[minReplicas, maxReplicas]`.
 */
export function decideAutoscaling(input: {
    readonly policy: AutoscalingPolicy
    readonly engine: AutoscalingEngine
    readonly currentReplicas: number
    readonly metrics: AutoscalingMetrics
    /** ISO timestamp of the last scale action, if any. */
    readonly lastScaleAt: string | null
    readonly now: Date
}): AutoscalingDecision {
    const { policy, engine, metrics } = input
    if (engine !== 'swarm') {
        return {
            action: 'unsupported',
            reason: `Horizontal scaling is unsupported for the ${engine} engine; only an active swarm has a desired replica count.`,
        }
    }
    if (!policy.enabled) {
        return {
            action: 'hold',
            desiredReplicas: input.currentReplicas,
            reason: 'Autoscaling is disabled.',
        }
    }
    if (
        !Number.isInteger(policy.minReplicas) ||
        !Number.isInteger(policy.maxReplicas) ||
        policy.minReplicas < 0 ||
        policy.maxReplicas < 1 ||
        policy.minReplicas > policy.maxReplicas
    ) {
        return {
            action: 'unsupported',
            reason: `Autoscaling bounds ${String(policy.minReplicas)}–${String(policy.maxReplicas)} are invalid.`,
        }
    }
    if (!Number.isFinite(input.currentReplicas)) {
        return {
            action: 'hold',
            desiredReplicas: policy.minReplicas,
            reason: 'The engine did not report a current replica count.',
        }
    }

    const current = Math.trunc(input.currentReplicas)
    if (input.lastScaleAt !== null) {
        const last = Date.parse(input.lastScaleAt)
        const cooldownMs = policy.cooldownSeconds * 1000
        if (Number.isFinite(last) && input.now.getTime() - last < cooldownMs) {
            return {
                action: 'hold',
                desiredReplicas: current,
                reason: `Autoscaling cooldown (${String(policy.cooldownSeconds)}s) has not elapsed.`,
            }
        }
    }

    if (metrics.sampleCount <= 0) {
        return {
            action: 'hold',
            desiredReplicas: current,
            reason: 'No running task metrics are available yet.',
        }
    }

    const cpuTarget = finiteNumber(policy.targetCpuPercent ?? null)
    const memoryTarget = finiteNumber(policy.targetMemoryPercent ?? null)
    if (cpuTarget === null && memoryTarget === null) {
        return {
            action: 'hold',
            desiredReplicas: current,
            reason: 'No CPU or memory target is configured.',
        }
    }

    const cpu = finiteNumber(metrics.cpuPercent)
    const memory = finiteNumber(metrics.memoryPercent)
    if (
        (cpuTarget !== null && cpu === null) ||
        (memoryTarget !== null && memory === null)
    ) {
        return {
            action: 'hold',
            desiredReplicas: current,
            reason: 'The configured target is missing its metric for this sample.',
        }
    }

    const wantsUp =
        (cpuTarget !== null && cpu !== null && cpu >= cpuTarget) ||
        (memoryTarget !== null && memory !== null && memory >= memoryTarget)

    if (wantsUp) {
        if (current >= policy.maxReplicas) {
            return {
                action: 'hold',
                desiredReplicas: policy.maxReplicas,
                reason: `Already at the maximum of ${String(policy.maxReplicas)} replica(s).`,
            }
        }
        const desired = Math.min(
            policy.maxReplicas,
            Math.max(policy.minReplicas, current + 1)
        )
        return {
            action: 'scale',
            direction: 'up',
            desiredReplicas: desired,
            reason: `CPU ${String(cpu ?? '—')}% / memory ${String(memory ?? '—')}% crossed a target.`,
        }
    }

    const spare =
        (cpuTarget === null ||
            (cpu !== null &&
                cpu <= cpuTarget * SCALE_DOWN_UTILIZATION_RATIO)) &&
        (memoryTarget === null ||
            (memory !== null &&
                memory <= memoryTarget * SCALE_DOWN_UTILIZATION_RATIO))
    if (!spare) {
        return {
            action: 'hold',
            desiredReplicas: current,
            reason: 'Utilization is between the scale-down threshold and the target.',
        }
    }
    if (current <= policy.minReplicas) {
        return {
            action: 'hold',
            desiredReplicas: policy.minReplicas,
            reason: `Already at the minimum of ${String(policy.minReplicas)} replica(s).`,
        }
    }
    const desired = Math.max(
        policy.minReplicas,
        Math.min(policy.maxReplicas, current - 1)
    )
    if (desired === current) {
        return {
            action: 'hold',
            desiredReplicas: current,
            reason: 'The replica count is already inside the configured bounds.',
        }
    }
    return {
        action: 'scale',
        direction: 'down',
        desiredReplicas: desired,
        reason: `CPU ${String(cpu ?? '—')}% / memory ${String(memory ?? '—')}% left spare capacity.`,
    }
}
