import type {
    ServiceHealthAlerting,
    ServiceHealthEvidenceSource,
    ServiceHealthHistory,
    ServiceHealthHistoryPoint,
    ServiceHealthUptimeWindow,
} from '@deployer/bff-contracts'

/**
 * The Health tab's view model: pure translations from the BFF's `ServiceHealthView` blocks to the
 * words and series the page renders. No React, no fetch and no fallback sample — a missing
 * reading stays missing instead of becoming zero or a made-up probe.
 */

/** Below this many samples a window has no percentage to report (the contract sends null). */
export const UPTIME_MIN_SAMPLES = 3

/** The chart tone vocabulary; the caller pairs a tone with a word, never colour alone. */
export type UptimeTone = 'live' | 'motion' | 'fault' | 'idle'

/** "1 probe" / "12 probes". */
export function probeCountLabel(samples: number): string {
    return `${String(samples)} ${samples === 1 ? 'probe' : 'probes'}`
}

/**
 * One uptime window as text. A known window reads "99.5% · 120 probes". A window without enough
 * samples stays unknown and names the count it has and the count it needs: "Unknown · 2 probes
 * (need 3)". An empty window says "no probes yet".
 *
 * The percentage is only ever printed when the window is known and carries at least
 * `UPTIME_MIN_SAMPLES` samples, so a producer that forgets the rule still cannot make the screen
 * invent a measurement.
 */
export function uptimeValueLabel(window: ServiceHealthUptimeWindow): string {
    if (
        window.state === 'known' &&
        window.percentage !== null &&
        window.samples >= UPTIME_MIN_SAMPLES
    ) {
        return `${window.percentage.toFixed(1)}% · ${probeCountLabel(window.samples)}`
    }
    if (window.samples === 0) return 'Unknown · no probes yet'
    if (window.samples < UPTIME_MIN_SAMPLES) {
        return `Unknown · ${probeCountLabel(window.samples)} (need ${String(UPTIME_MIN_SAMPLES)})`
    }
    return `Unknown · ${probeCountLabel(window.samples)}`
}

/**
 * The tone for an uptime window: idle when there is no reading, live from 99%, motion from 95%
 * and fault below that. It grades a measured window only; an unknown or too-small window is
 * never red.
 */
export function uptimeTone(window: ServiceHealthUptimeWindow): UptimeTone {
    if (
        window.state !== 'known' ||
        window.percentage === null ||
        window.samples < UPTIME_MIN_SAMPLES
    ) {
        return 'idle'
    }
    if (window.percentage >= 99) return 'live'
    if (window.percentage >= 95) return 'motion'
    return 'fault'
}

export interface LatencySeries {
    /** Latency readings in milliseconds, oldest first. */
    values: number[]
    /** One ISO timestamp per value, in the same order. */
    times: string[]
}

/**
 * The latency points of the stored history, oldest first. A point without a latency reading is
 * dropped together with its timestamp, so `values` and `times` stay aligned and the chart never
 * gets a gap pretending to be zero.
 */
export function latencySeries(
    history: ServiceHealthHistory | null
): LatencySeries {
    const values: number[] = []
    const times: string[] = []
    for (const point of history?.points ?? []) {
        if (point.latencyMs === null) continue
        values.push(point.latencyMs)
        times.push(point.at)
    }
    return { values, times }
}

/** The newest `limit` stored probes (the contract sends oldest first). */
export function recentProbes(
    history: ServiceHealthHistory | null,
    limit = 8
): ServiceHealthHistoryPoint[] {
    if (history === null || limit <= 0) return []
    return history.points.slice(-limit).reverse()
}

/** A missing HTTP status is an em dash, never a fabricated success. */
export function httpStatusLabel(value: number | null): string {
    return value === null ? '—' : String(value)
}

/** A missing latency is an em dash, never 0 ms. */
export function latencyLabel(value: number | null): string {
    return value === null ? '—' : `${String(value)} ms`
}

/** Alerts "On"/"Off"; no stored configuration is a third state, not "Off". */
export function alertingLabel(
    alerting: ServiceHealthAlerting | null
): 'On' | 'Off' | 'Not configured' {
    if (alerting === null) return 'Not configured'
    return alerting.enabled ? 'On' : 'Off'
}

/** Whether one delivery channel has a stored target; the target itself is never sent. */
export function configuredLabel(
    configured: boolean
): 'Configured' | 'Not configured' {
    return configured ? 'Configured' : 'Not configured'
}

/**
 * The sources a caller should pass to `NotChecked`: `history` is handled by its own alert, which
 * says the probe store could not be read instead of claiming the platform stores nothing.
 */
export function nonHistorySources(
    sources: readonly ServiceHealthEvidenceSource[]
): ServiceHealthEvidenceSource[] {
    return sources.filter((source) => source !== 'history')
}
