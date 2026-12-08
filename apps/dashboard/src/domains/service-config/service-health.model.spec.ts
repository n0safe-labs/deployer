import { describe, expect, it } from 'vitest'

import type {
    ServiceHealthAlerting,
    ServiceHealthHistory,
    ServiceHealthHistoryPoint,
    ServiceHealthUptimeWindow,
} from '@deployer/bff-contracts'

import {
    UPTIME_MIN_SAMPLES,
    alertingLabel,
    configuredLabel,
    httpStatusLabel,
    latencyLabel,
    latencySeries,
    nonHistorySources,
    probeCountLabel,
    recentProbes,
    uptimeTone,
    uptimeValueLabel,
} from './service-health.model'

function point(
    at: string,
    latencyMs: number | null,
    status: ServiceHealthHistoryPoint['status'] = 'healthy'
): ServiceHealthHistoryPoint {
    return {
        at,
        status,
        latencyMs,
        httpStatus: latencyMs === null ? null : 200,
    }
}

function stored(points: ServiceHealthHistoryPoint[]): ServiceHealthHistory {
    return { windowSeconds: 86_400, points, truncated: false }
}

function window(
    overrides: Partial<ServiceHealthUptimeWindow> = {}
): ServiceHealthUptimeWindow {
    return { percentage: 99.5, samples: 120, state: 'known', ...overrides }
}

const alerting: ServiceHealthAlerting = {
    enabled: true,
    webhookConfigured: true,
    emailConfigured: false,
    lastFailureAt: null,
    lastRecoveryAt: null,
}

describe('uptimeValueLabel', () => {
    it('prints one decimal and the sample count for a known window', () => {
        expect(uptimeValueLabel(window())).toBe('99.5% · 120 probes')
    })

    it('keeps a round percentage at one decimal', () => {
        expect(uptimeValueLabel(window({ percentage: 100, samples: 3 }))).toBe(
            '100.0% · 3 probes'
        )
    })

    it('says no probes yet for an empty window', () => {
        expect(
            uptimeValueLabel(
                window({ state: 'unknown', percentage: null, samples: 0 })
            )
        ).toBe('Unknown · no probes yet')
    })

    it('names the samples it has and the samples it needs', () => {
        expect(
            uptimeValueLabel(
                window({ state: 'unknown', percentage: null, samples: 2 })
            )
        ).toBe('Unknown · 2 probes (need 3)')
    })

    it('uses the singular for one probe', () => {
        expect(
            uptimeValueLabel(
                window({ state: 'unknown', percentage: null, samples: 1 })
            )
        ).toBe('Unknown · 1 probe (need 3)')
    })

    it('keeps a window unknown when the payload marks it unknown', () => {
        const label = uptimeValueLabel(
            window({ state: 'unknown', percentage: 100, samples: 120 })
        )
        expect(label).toBe('Unknown · 120 probes')
        expect(label).not.toContain('%')
    })

    it('never prints a percentage below the minimum, even when one is present', () => {
        const label = uptimeValueLabel(
            window({ state: 'known', percentage: 100, samples: 2 })
        )
        expect(label).not.toContain('%')
        expect(label).toContain('(need 3)')
    })

    it('never turns zero samples into 0%', () => {
        const label = uptimeValueLabel(
            window({ state: 'unknown', percentage: 0, samples: 0 })
        )
        expect(label).toBe('Unknown · no probes yet')
        expect(label).not.toContain('0%')
    })
})

describe('uptimeTone', () => {
    it('is live from 99%', () => {
        expect(uptimeTone(window({ percentage: 99 }))).toBe('live')
        expect(uptimeTone(window({ percentage: 99.9 }))).toBe('live')
    })

    it('is motion from 95% to below 99%', () => {
        expect(uptimeTone(window({ percentage: 95 }))).toBe('motion')
        expect(uptimeTone(window({ percentage: 98.9 }))).toBe('motion')
    })

    it('is fault below 95%', () => {
        expect(uptimeTone(window({ percentage: 94.9 }))).toBe('fault')
    })

    it('is idle when the window is unknown', () => {
        expect(uptimeTone(window({ state: 'unknown' }))).toBe('idle')
    })

    it('is idle below the minimum sample count', () => {
        expect(uptimeTone(window({ percentage: 100, samples: 2 }))).toBe('idle')
    })
})

describe('latencySeries', () => {
    it('drops points without a latency reading and keeps times aligned', () => {
        const series = latencySeries(
            stored([
                point('2026-01-01T00:00:00.000Z', 10),
                point('2026-01-01T00:01:00.000Z', null),
                point('2026-01-01T00:02:00.000Z', 30),
            ])
        )
        expect(series.values).toEqual([10, 30])
        expect(series.times).toEqual([
            '2026-01-01T00:00:00.000Z',
            '2026-01-01T00:02:00.000Z',
        ])
    })

    it('returns two empty arrays for an unread history', () => {
        expect(latencySeries(null)).toEqual({ values: [], times: [] })
    })

    it('returns two empty arrays when the store has no samples', () => {
        expect(latencySeries(stored([]))).toEqual({ values: [], times: [] })
    })

    it('leaves a single measured point alone for the caller to judge', () => {
        const series = latencySeries(
            stored([point('2026-01-01T00:00:00.000Z', 12)])
        )
        expect(series.values).toHaveLength(1)
        expect(series.times).toHaveLength(1)
    })
})

describe('recentProbes', () => {
    const points = Array.from({ length: 10 }, (_, index) =>
        point(
            `2026-01-01T00:0${String(index)}:00.000Z`,
            index,
            index % 2 === 0 ? 'healthy' : 'unhealthy'
        )
    )

    it('returns the newest first', () => {
        expect(
            recentProbes(stored(points)).map((entry) => entry.latencyMs)
        ).toEqual([9, 8, 7, 6, 5, 4, 3, 2])
    })

    it('defaults to eight probes', () => {
        expect(recentProbes(stored(points))).toHaveLength(8)
    })

    it('honours a custom limit', () => {
        expect(
            recentProbes(stored(points), 2).map((entry) => entry.latencyMs)
        ).toEqual([9, 8])
    })

    it('returns nothing for an unread history', () => {
        expect(recentProbes(null)).toEqual([])
    })

    it('returns nothing for a non-positive limit', () => {
        expect(recentProbes(stored(points), 0)).toEqual([])
    })
})

describe('labels', () => {
    it('shows an em dash for a missing HTTP status', () => {
        expect(httpStatusLabel(null)).toBe('—')
        expect(httpStatusLabel(204)).toBe('204')
    })

    it('shows an em dash for a missing latency', () => {
        expect(latencyLabel(null)).toBe('—')
        expect(latencyLabel(123)).toBe('123 ms')
    })

    it('separates alerts off from no stored alert configuration', () => {
        expect(alertingLabel(null)).toBe('Not configured')
        expect(alertingLabel(alerting)).toBe('On')
        expect(alertingLabel({ ...alerting, enabled: false })).toBe('Off')
    })

    it('names a delivery channel as configured or not', () => {
        expect(configuredLabel(true)).toBe('Configured')
        expect(configuredLabel(false)).toBe('Not configured')
    })

    it('pluralises probe counts', () => {
        expect(probeCountLabel(0)).toBe('0 probes')
        expect(probeCountLabel(1)).toBe('1 probe')
        expect(probeCountLabel(2)).toBe('2 probes')
    })

    it('filters history out of the NotChecked sources', () => {
        expect(nonHistorySources(['history', 'containers'])).toEqual([
            'containers',
        ])
        expect(nonHistorySources(['history'])).toEqual([])
    })

    it('keeps the minimum at three samples', () => {
        expect(UPTIME_MIN_SAMPLES).toBe(3)
    })
})
