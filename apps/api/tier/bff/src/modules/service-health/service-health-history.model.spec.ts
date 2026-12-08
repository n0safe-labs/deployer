import { describe, expect, it } from 'vitest'

import {
    MIN_UPTIME_SAMPLES,
    SERVICE_HEALTH_HISTORY_LIMIT,
    SERVICE_HEALTH_HISTORY_WINDOW_SECONDS,
    serviceHealthHttpStatusOf,
    toServiceHealthAlerting,
    toServiceHealthEnvironments,
    toServiceHealthHistory,
    toServiceHealthLastProbe,
    toServiceHealthUptime,
    toServiceHealthUptimeWindow,
    type ServiceHealthProbeRow,
} from './service-health-history.model'

const BASE_TIME = Date.parse('2026-12-08T12:00:00.000Z')

function probe(
    overrides: Partial<ServiceHealthProbeRow> = {}
): ServiceHealthProbeRow {
    return {
        checkedAt: new Date(BASE_TIME),
        status: 'healthy',
        message: 'ok',
        details: { httpStatus: 200 },
        responseTime: 12,
        ...overrides,
    }
}

function probesNewestFirst(count: number): ServiceHealthProbeRow[] {
    return Array.from({ length: count }, (_, index) =>
        probe({ checkedAt: new Date(BASE_TIME - index * 1000) })
    )
}

describe('toServiceHealthHistory', () => {
    it('maps the newest-first rows to an oldest-first bounded series', () => {
        const history = toServiceHealthHistory(probesNewestFirst(3))

        expect(history.windowSeconds).toBe(
            SERVICE_HEALTH_HISTORY_WINDOW_SECONDS
        )
        expect(history.truncated).toBe(false)
        expect(history.points.map((point) => point.at)).toEqual([
            '2026-12-08T11:59:58.000Z',
            '2026-12-08T11:59:59.000Z',
            '2026-12-08T12:00:00.000Z',
        ])
    })

    it('keeps the newest 200 and marks the window truncated when 201 rows exist', () => {
        const history = toServiceHealthHistory(
            probesNewestFirst(SERVICE_HEALTH_HISTORY_LIMIT + 1)
        )

        expect(history.truncated).toBe(true)
        expect(history.points).toHaveLength(SERVICE_HEALTH_HISTORY_LIMIT)
        // The first row of the fetch is the NEWEST; the truncated tail is the oldest.
        expect(history.points.at(-1)?.at).toBe('2026-12-08T12:00:00.000Z')
        expect(history.points[0]?.at).toBe(
            new Date(
                BASE_TIME - (SERVICE_HEALTH_HISTORY_LIMIT - 1) * 1000
            ).toISOString()
        )
    })

    it('maps latency and the stored http status without inventing either', () => {
        const history = toServiceHealthHistory([
            probe({
                status: 'unhealthy',
                responseTime: 900,
                details: { httpStatus: 503, body: 'provider body' },
            }),
            probe({ responseTime: null, details: null }),
        ])

        expect(history.points).toEqual([
            {
                at: '2026-12-08T12:00:00.000Z',
                status: 'healthy',
                latencyMs: null,
                httpStatus: null,
                environmentId: null,
            },
            {
                at: '2026-12-08T12:00:00.000Z',
                status: 'unhealthy',
                latencyMs: 900,
                httpStatus: 503,
                environmentId: null,
            },
        ])
    })
})

describe('serviceHealthHttpStatusOf', () => {
    it('reads only an integer httpStatus from an object', () => {
        expect(serviceHealthHttpStatusOf({ httpStatus: 503 })).toBe(503)
        expect(serviceHealthHttpStatusOf({ httpStatus: '503' })).toBeNull()
        expect(serviceHealthHttpStatusOf({ httpStatus: 200.5 })).toBeNull()
        expect(serviceHealthHttpStatusOf([{ httpStatus: 200 }])).toBeNull()
        expect(serviceHealthHttpStatusOf(null)).toBeNull()
        expect(serviceHealthHttpStatusOf('200')).toBeNull()
    })
})

describe('toServiceHealthUptimeWindow', () => {
    it('reports a ratio rounded to one decimal once the sample floor is met', () => {
        const window = toServiceHealthUptimeWindow([
            { status: 'healthy', count: 2 },
            { status: 'unhealthy', count: 1 },
        ])

        expect(window).toEqual({
            percentage: 66.7,
            samples: 3,
            state: 'known',
        })
    })

    it('keeps the percentage null below the sample floor but keeps the count', () => {
        const window = toServiceHealthUptimeWindow([
            { status: 'healthy', count: 1 },
            { status: 'unhealthy', count: 1 },
        ])

        expect(window.samples).toBe(2)
        expect(window.samples).toBeLessThan(MIN_UPTIME_SAMPLES)
        expect(window).toEqual({
            percentage: null,
            samples: 2,
            state: 'unknown',
        })
    })

    it('excludes starting and unknown samples from the ratio', () => {
        const window = toServiceHealthUptimeWindow([
            { status: 'healthy', count: 3 },
            { status: 'starting', count: 50 },
            { status: 'unknown', count: 50 },
        ])

        expect(window).toEqual({ percentage: 100, samples: 3, state: 'known' })
    })

    it('answers an honest zero-sample window', () => {
        expect(toServiceHealthUptimeWindow([])).toEqual({
            percentage: null,
            samples: 0,
            state: 'unknown',
        })
    })
})

describe('toServiceHealthUptime', () => {
    it('labels day/week/month independently', () => {
        const uptime = toServiceHealthUptime(
            [{ status: 'healthy', count: 3 }],
            [],
            [{ status: 'unhealthy', count: 4 }]
        )

        expect(uptime.day.state).toBe('known')
        expect(uptime.week.state).toBe('unknown')
        expect(uptime.month.percentage).toBe(0)
    })
})

describe('toServiceHealthLastProbe', () => {
    it('maps the stored safe message and probe facts', () => {
        const lastProbe = toServiceHealthLastProbe(
            probe({
                status: 'unhealthy',
                message: 'probe timed out',
                responseTime: 5000,
                details: { httpStatus: 504 },
            })
        )

        expect(lastProbe).toEqual({
            observedAt: '2026-12-08T12:00:00.000Z',
            status: 'unhealthy',
            latencyMs: 5000,
            httpStatus: 504,
            message: 'probe timed out',
        })
    })
})

describe('toServiceHealthAlerting', () => {
    it('is null when the service stores no alert configuration', () => {
        expect(toServiceHealthAlerting(null, null, null)).toBeNull()
    })

    it('reports configured targets as booleans and never returns their values', () => {
        const alerting = toServiceHealthAlerting(
            {
                alertOnFailure: true,
                alertWebhookUrl: '  https://hooks.example.com/secret  ',
                alertEmail: '   ',
            },
            '2026-12-08T10:00:00.000Z',
            '2026-12-08T10:05:00.000Z'
        )

        expect(alerting).toEqual({
            enabled: true,
            webhookConfigured: true,
            emailConfigured: false,
            lastFailureAt: '2026-12-08T10:00:00.000Z',
            lastRecoveryAt: '2026-12-08T10:05:00.000Z',
        })
        expect(Object.keys(alerting ?? {})).not.toContain('alertWebhookUrl')
        expect(JSON.stringify(alerting)).not.toContain('hooks.example.com')
        expect(JSON.stringify(alerting)).not.toContain('secret')
    })

    it('keeps absent failure and recovery times null', () => {
        const alerting = toServiceHealthAlerting(
            {
                alertOnFailure: false,
                alertWebhookUrl: null,
                alertEmail: null,
            },
            null,
            null
        )

        expect(alerting?.enabled).toBe(false)
        expect(alerting?.lastFailureAt).toBeNull()
        expect(alerting?.lastRecoveryAt).toBeNull()
    })
})

describe('toServiceHealthEnvironments', () => {
    const counts = [
        { status: 'healthy' as const, count: 9 },
        { status: 'unhealthy' as const, count: 1 },
    ]

    it('groups each environment with its own uptime and newest probe', () => {
        const rows = toServiceHealthEnvironments([
            {
                environmentId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
                environment: 'production',
                day: counts,
                week: counts,
                month: counts,
                lastProbe: probe({
                    environmentId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
                }),
            },
            {
                environmentId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
                environment: 'qa',
                day: counts,
                week: counts,
                month: counts,
                lastProbe: null,
            },
        ])
        expect(rows.map((row) => row.environment)).toEqual(['production', 'qa'])
        expect(rows[0]?.uptime.day.percentage).toBe(90)
        expect(rows[0]?.lastProbe?.status).toBe('healthy')
        expect(rows[1]?.lastProbe).toBeNull()
    })

    it('drops a bucket that names no environment instead of rendering an unnamed row', () => {
        expect(
            toServiceHealthEnvironments([
                {
                    environmentId: null,
                    environment: null,
                    day: counts,
                    week: counts,
                    month: counts,
                    lastProbe: null,
                },
                {
                    environmentId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
                    environment: 'production',
                    day: [],
                    week: [],
                    month: [],
                    lastProbe: null,
                },
            ]).map((row) => row.environment)
        ).toEqual(['production'])
    })
})
