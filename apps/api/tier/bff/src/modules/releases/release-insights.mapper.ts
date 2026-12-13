import type {
    ReleaseInsightEvent,
    ReleaseInsightGrouping,
    ReleaseInsights,
} from '@deployer/bff-contracts'
import type {
    DeploymentWindowEvent,
    DeploymentWindowGroupBy,
} from '@deployer/runtime-contracts/modules/deployment/window'

const DAY_MS = 24 * 60 * 60 * 1_000

const RANGE_MS: Record<ReleaseInsights['range'], number> = {
    '1d': DAY_MS,
    '3d': 3 * DAY_MS,
    '7d': 7 * DAY_MS,
    '30d': 30 * DAY_MS,
    '90d': 90 * DAY_MS,
}

/**
 * The one window both reads are scoped to.
 *
 * ── WHY IT IS COMPUTED HERE, ONCE ───────────────────────────────────────────
 * Identity's series and the runtime's marker lane must describe the same span. Two
 * `new Date()` calls seconds apart (or two presets the two sources resolve slightly
 * differently) would let a marker sit outside the bars above it. The caller takes this
 * pair and hands the SAME dates to the runtime, so the drift is impossible.
 */
export function insightWindow(range: ReleaseInsights['range']): {
    from: Date
    to: Date
} {
    const to = new Date()
    return { from: new Date(to.getTime() - RANGE_MS[range]), to }
}

/** Identity folds `service`/`project` only; the other dimensions are the runtime's. */
export function identityGroupingFor(
    grouping: ReleaseInsightGrouping
): 'service' | 'project' {
    return grouping === 'project' ? 'project' : 'service'
}

/**
 * The runtime owns `environment`/`status`/`day`; `service`/`project` take their counts
 * from identity, so the runtime is only asked for the marker lane (folded on `status`).
 */
export function windowGroupingFor(
    grouping: ReleaseInsightGrouping
): DeploymentWindowGroupBy {
    return grouping === 'environment' ||
        grouping === 'status' ||
        grouping === 'day'
        ? grouping
        : 'status'
}

/** The runtime's counts under the screen's breakdown shape; its key is already the label. */
export function toRuntimeBreakdown(
    breakdown: readonly {
        readonly key: string
        readonly deployments: number
        readonly rollbacks: number
    }[]
): ReleaseInsights['breakdown'] {
    return breakdown.map((entry) => ({
        key: entry.key,
        label: entry.key,
        releases: entry.deployments,
        rollbacks: entry.rollbacks,
    }))
}

/**
 * The marker lane, in the runtime's own order (newest first).
 *
 * `nameOf` resolves each service once for the request; a failed read falls back to the
 * id, because a marker is still true without the name and a wrong name never is.
 */
export function toInsightEvents(
    events: readonly DeploymentWindowEvent[],
    nameOf: (serviceId: string) => string
): ReleaseInsightEvent[] {
    return events.map((event) => ({
        id: event.id,
        kind: event.kind,
        at: event.at.toISOString(),
        outcome: event.outcome,
        deploymentId: event.deploymentId,
        serviceId: event.serviceId,
        environment: event.environment,
        label: nameOf(event.serviceId),
    }))
}
