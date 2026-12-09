import type {
    FleetNode,
    FleetTask,
    ReleaseInsights,
    ReleaseInsightTotals,
} from '@deployer/bff-contracts'
import type { Tone } from '@deployer/ui/dashboard'

/**
 * Pure models for the Board and the Fleet screens: what is derived from real data. No React
 * here, so it has a spec.
 */

// ─── Capacity gauges ────────────────────────────────────────────────────────

/** A capacity bar is `fault` above 90 % and `live` otherwise: orange stays for work in flight. */
export function gaugeTone(percent: number): Tone {
    return percent > 90 ? 'fault' : 'live'
}

/** Fraction (0 to 1) to a whole percent; null stays null (no sample is not 0 %). */
export function percentOf(fraction: number | null): number | null {
    return fraction === null
        ? null
        : Math.round(Math.min(1, Math.max(0, fraction)) * 100)
}

// ─── Release activity (real) ────────────────────────────────────────────────

export interface ActivityDay {
    /** UTC day, `2026-11-25`. */
    readonly day: string
    readonly total: number
}

/**
 * The last `days` UTC days ending today, filled from the insights series. A day the series does
 * not mention had no releases. The server's series carries one window-wide success rate, not a
 * per-bucket outcome split, so this model counts releases and never manufactures a daily
 * success/failure breakdown from `point.successRate`.
 */
export function activityDays(
    points: ReleaseInsights['series'],
    days = 14,
    now: number = Date.now()
): ActivityDay[] {
    const byDay = new Map<string, number>()
    for (const point of points) byDay.set(point.at.slice(0, 10), point.releases)
    const out: ActivityDay[] = []
    for (let offset = days - 1; offset >= 0; offset -= 1) {
        const day = new Date(now - offset * 86_400_000)
            .toISOString()
            .slice(0, 10)
        out.push({ day, total: byDay.get(day) ?? 0 })
    }
    return out
}

/** "Last 14 days: 22 deployments. Busiest day …": the text twin of the strip. */
export function activitySummary(days: readonly ActivityDay[]): string {
    const total = days.reduce((sum, day) => sum + day.total, 0)
    const first = days[0]
    if (total === 0 || first === undefined)
        return `No deployments in the last ${String(days.length)} days.`
    const busiest = days.reduce(
        (best, day) => (day.total > best.total ? day : best),
        first
    )
    return `Last ${String(days.length)} days: ${String(total)} ${total === 1 ? 'deployment' : 'deployments'}. Busiest day ${busiest.day} with ${String(busiest.total)}.`
}

/** The window-wide rate the server measured; never derived from the per-day series. */
export function windowSuccessRate(
    totals: ReleaseInsightTotals | null | undefined
): number | null {
    return totals?.successRate ?? null
}

// ─── Placement (real) ───────────────────────────────────────────────────────

export interface PlacementRow {
    service: string
    images: string[]
    tasks: number
    running: number
    failing: number
}

/** The node's tasks grouped by service: where each service has replicas. */
export function placementRows(tasks: readonly FleetTask[]): PlacementRow[] {
    const byService = new Map<string, PlacementRow>()
    for (const task of tasks) {
        const row = byService.get(task.serviceName) ?? {
            service: task.serviceName,
            images: [],
            tasks: 0,
            running: 0,
            failing: 0,
        }
        row.tasks += 1
        if (task.state === 'running') row.running += 1
        if (
            task.error !== null ||
            task.state === 'failed' ||
            task.state === 'rejected'
        )
            row.failing += 1
        if (!row.images.includes(task.image)) row.images.push(task.image)
        byService.set(task.serviceName, row)
    }
    return [...byService.values()].sort((a, b) =>
        a.service.localeCompare(b.service)
    )
}

/** Nodes that can be measured: registered ones report usage. */
export function nodeUsage(node: FleetNode): {
    cpu: number | null
    memory: number | null
} {
    return {
        cpu: percentOf(node.cpuUsage),
        memory: percentOf(node.memoryUsage),
    }
}
