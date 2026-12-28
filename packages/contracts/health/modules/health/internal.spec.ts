import { describe, expect, it } from 'vitest'

import {
    healthContract,
    healthInternalAnalyticsOutput,
    healthInternalContract,
    healthInternalHistoryOutput,
    healthInternalLatestOutput,
    healthInternalSloOutput,
} from './index'

const CHECKED_AT = new Date('2026-12-14T10:00:00.000Z')

const probe = {
    checkedAt: CHECKED_AT,
    status: 'healthy',
    message: 'ok',
    details: { latencyMs: 3 },
    responseTime: 12,
    environmentId: null,
} as const

describe('health internal contract', () => {
    it('parses the bounded probe-store history', () => {
        const parsed = healthInternalHistoryOutput.parse({
            history: [probe],
            day: [{ status: 'healthy', count: 1 }],
            week: [{ status: 'unhealthy', count: 2 }],
            month: [],
            latest: probe,
            config: {
                alertOnFailure: true,
                alertWebhookUrl: null,
                alertEmail: null,
            },
            lastFailureAt: CHECKED_AT,
            lastRecoveryAt: null,
            environments: [
                {
                    environmentId: 'env-1',
                    environmentName: 'production',
                    status: 'healthy',
                    day: 1,
                    week: 1,
                    month: 1,
                },
            ],
            environmentLatest: [
                {
                    environmentId: 'env-1',
                    environmentName: 'production',
                    checkedAt: CHECKED_AT,
                    status: 'healthy',
                    message: 'ok',
                    details: null,
                    responseTime: 12,
                },
            ],
        })

        expect(parsed.history).toHaveLength(1)
        expect(parsed.environments[0]?.day).toBe(1)
    })

    it('parses the newest probe per service', () => {
        const parsed = healthInternalLatestOutput.parse({
            rows: [
                {
                    serviceId: 'svc-1',
                    status: 'unhealthy',
                    checkedAt: CHECKED_AT,
                },
            ],
        })

        expect(parsed.rows[0]?.status).toBe('unhealthy')
    })

    it('parses the analytics latest probes and windowed counts', () => {
        const parsed = healthInternalAnalyticsOutput.parse({
            latest: [
                {
                    serviceId: 'svc-1',
                    status: 'unknown',
                    message: 'no answer',
                    checkedAt: CHECKED_AT,
                    responseTime: null,
                },
            ],
            stats: [{ serviceId: 'svc-1', status: 'unknown', count: 4 }],
        })

        expect(parsed.latest[0]?.responseTime).toBeNull()
        expect(parsed.stats[0]?.count).toBe(4)
    })

    it('parses the service SLO windows', () => {
        const window = {
            samples: 10,
            good: 9,
            latencyGood: 8,
            p95Ms: 120.5,
        }
        const parsed = healthInternalSloOutput.parse({
            rows: [
                {
                    serviceId: 'svc-1',
                    projectId: 'project-1',
                    serviceName: 'api',
                    windows: {
                        oneHour: window,
                        sixHours: window,
                        day: window,
                        month: { ...window, p95Ms: null },
                    },
                },
            ],
        })

        expect(parsed.rows[0]?.windows.oneHour.good).toBe(9)
        expect(parsed.rows[0]?.windows.month.p95Ms).toBeNull()
    })

    it('rejects a status outside the probe vocabulary', () => {
        expect(() =>
            healthInternalLatestOutput.parse({
                rows: [
                    {
                        serviceId: 'svc-1',
                        status: 'degraded',
                        checkedAt: CHECKED_AT,
                    },
                ],
            })
        ).toThrow()
    })

    it('exposes exactly the four peer reads', () => {
        expect(Object.keys(healthInternalContract)).toEqual([
            'history',
            'latest',
            'analytics',
            'slo',
        ])
    })

    it('keeps the peer reads off the public router', () => {
        expect(Object.keys(healthContract)).toEqual(['check', 'detailed'])
        for (const key of ['history', 'latest', 'analytics', 'slo']) {
            expect(healthContract).not.toHaveProperty(key)
        }
    })
})
