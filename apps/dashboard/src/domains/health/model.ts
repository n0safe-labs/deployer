import type { RuntimeAppHealthHistory } from '@deployer/bff-contracts'

/**
 * Pure presentation model for the runtime-app health history view.
 *
 * A healthy verdict requires both `state: 'ready'` and evidence from a report
 * or probe. Missing evidence stays honestly unknown, never green.
 */

export type HealthReport = RuntimeAppHealthHistory['reports'][number]
export type HealthProbeStatus = RuntimeAppHealthHistory['latestProbe']['status']

export type HealthHistoryRow = {
    readonly id: string
    readonly readiness: HealthReport['readiness']
    readonly transition: HealthReport['transition']
    readonly previousReadiness: HealthReport['previousReadiness']
    readonly liveness: HealthReport['liveness']
    readonly runner: string
    readonly reportedAt: string
    readonly componentCount: number
    readonly dependencyCount: number
}

export type HealthTone = 'live' | 'motion' | 'fault' | 'idle' | 'unknown'

export type HealthDetailKey =
    | 'ready-report'
    | 'ready-probe'
    | 'degraded'
    | 'not-ready'
    | 'no-evidence'
    | 'status-unknown'

export type HealthVerdict = {
    readonly state: RuntimeAppHealthHistory['state']
    readonly source: RuntimeAppHealthHistory['source']
    readonly tone: HealthTone
    readonly healthy: boolean
    readonly honestUnknown: boolean
    readonly detailKey: HealthDetailKey
}

export function mapProbeStatus(
    status: HealthProbeStatus
): RuntimeAppHealthHistory['state'] {
    switch (status) {
        case 'healthy':
            return 'ready'
        case 'unhealthy':
            return 'not_ready'
        case 'starting':
        case 'unknown':
            return 'unknown'
    }
}

export function healthHistoryRows(
    page: RuntimeAppHealthHistory
): HealthHistoryRow[] {
    return page.reports.map((report) => ({
        id: report.id,
        readiness: report.readiness,
        transition: report.transition,
        previousReadiness: report.previousReadiness,
        liveness: report.liveness,
        runner: report.runner,
        reportedAt: report.reportedAt,
        componentCount: report.components.length,
        dependencyCount: report.dependencies.length,
    }))
}

export function healthVerdict(page: RuntimeAppHealthHistory): HealthVerdict {
    const hasEvidence = page.source !== 'none'
    const healthy = page.state === 'ready' && hasEvidence
    const honestUnknown = page.state === 'unknown' || page.source === 'none'

    let tone: HealthTone
    if (healthy) tone = 'live'
    else if (hasEvidence && page.state === 'degraded') tone = 'motion'
    else if (hasEvidence && page.state === 'not_ready') tone = 'fault'
    else if (page.source === 'none') tone = 'idle'
    else tone = 'unknown'

    let detailKey: HealthDetailKey
    if (healthy) {
        detailKey = page.source === 'probe' ? 'ready-probe' : 'ready-report'
    } else if (hasEvidence && page.state === 'degraded') {
        detailKey = 'degraded'
    } else if (hasEvidence && page.state === 'not_ready') {
        detailKey = 'not-ready'
    } else if (page.source === 'none') {
        detailKey = 'no-evidence'
    } else {
        detailKey = 'status-unknown'
    }

    return {
        state: page.state,
        source: page.source,
        tone,
        healthy,
        honestUnknown,
        detailKey,
    }
}

export function healthTransitionCounts(page: RuntimeAppHealthHistory): {
    readonly first: number
    readonly changed: number
    readonly unchanged: number
} {
    const counts = { first: 0, changed: 0, unchanged: 0 }
    for (const report of page.reports) {
        counts[report.transition] += 1
    }
    return counts
}
