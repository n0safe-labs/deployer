import type { DeploymentGroupBy } from '@/domains/analytics/types'

/** One deployment run placed on the activity chart's time axis. */
export interface RunMarker {
    id: string
    serviceName: string
    /** The run's own outcome — what the tick is toned by. */
    status: string
    /** Epoch ms of the run's `createdAt`. */
    at: number
    /** 0…100 across the chart's window. */
    xPercent: number
}

/**
 * The subset of a run a marker needs. The activity payload now carries the runs
 * of the range it plotted, so the marker source and the bars cover the SAME
 * window — no second list, no "newest 100" truncation.
 */
export interface RunMarkerSource {
    id: string
    serviceName: string
    status: string
    createdAt: string | Date
}

/**
 * Place the runs that fall inside the chart's window.
 *
 * Runs older than the window are dropped rather than clamped to the left edge: a
 * tick at 0% would claim "a run happened at the start of the range" and send the
 * reader looking in a bucket that only ever held older history.
 */
export function planRunMarkers(
    runs: readonly RunMarkerSource[],
    window: { start: number; end: number }
): RunMarker[] {
    const span = window.end - window.start
    if (span <= 0) return []
    return runs
        .map((run) => ({
            run,
            at:
                run.createdAt instanceof Date
                    ? run.createdAt.getTime()
                    : new Date(run.createdAt).getTime(),
        }))
        .filter(
            ({ at }) =>
                Number.isFinite(at) && at >= window.start && at <= window.end
        )
        .sort((a, b) => a.at - b.at)
        .map(({ run, at }) => ({
            id: run.id,
            serviceName: run.serviceName,
            status: run.status,
            at,
            xPercent: ((at - window.start) / span) * 100,
        }))
}
