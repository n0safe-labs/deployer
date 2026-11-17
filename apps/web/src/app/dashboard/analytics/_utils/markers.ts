/** One deployment run placed on the activity chart's time axis. */
export interface RunMarker {
    id: string
    serviceName: string
    status: string
    /** Epoch ms of the run's `createdAt`. */
    at: number
    /** 0…100 across the chart's window. */
    xPercent: number
}

/** The subset of a deployment row a marker needs; keeps the module entity-free. */
export interface RunMarkerSource {
    id: string
    serviceId: string
    status: string
    createdAt: string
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
    serviceName: (serviceId: string) => string,
    window: { start: number; end: number }
): RunMarker[] {
    const span = window.end - window.start
    if (span <= 0) return []
    return runs
        .map((run) => ({ run, at: new Date(run.createdAt).getTime() }))
        .filter(
            ({ at }) =>
                Number.isFinite(at) && at >= window.start && at <= window.end
        )
        .sort((a, b) => a.at - b.at)
        .map(({ run, at }) => ({
            id: run.id,
            serviceName: serviceName(run.serviceId),
            status: run.status,
            at,
            xPercent: ((at - window.start) / span) * 100,
        }))
}
