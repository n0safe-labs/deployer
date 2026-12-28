import { describe, expect, it } from 'vitest'

import {
    runtimeDeploymentCountsByStatusOutputSchema,
    runtimeDeploymentQueueSummaryOutputSchema,
    runtimeDeploymentSloInputSchema,
    runtimeDeploymentSloOutputSchema,
    runtimeInternalContract,
    runtimeRecentDeploymentsInputSchema,
    runtimeRecentDeploymentsOutputSchema,
    runtimeScheduleImportInputSchema,
    runtimeScheduleImportItemSchema,
    runtimeScheduleImportOutputSchema,
    scheduleContract,
} from './index'

const SERVICE_ID = '3f1c1c2e-6d4a-4b1e-9a2e-1c2d3e4f5a6b'

const item = {
    name: 'nightly',
    enabled: true,
    kind: 'cron',
    expression: '0 3 * * *',
    timezone: 'UTC',
    overlap: 'skip',
    command: 'echo ok',
    steps: null,
    retries: 0,
    timeoutSeconds: 600,
    ttlSeconds: 3600,
} as const

describe('runtime internal contract', () => {
    it('parses a schedule import input', () => {
        const parsed = runtimeScheduleImportInputSchema.parse({
            serviceId: SERVICE_ID,
            schedules: [item],
        })

        expect(parsed.schedules).toHaveLength(1)
        expect(parsed.schedules[0]?.name).toBe('nightly')
    })

    it('allows steps with a null command', () => {
        const parsed = runtimeScheduleImportItemSchema.parse({
            ...item,
            command: null,
            steps: [{ name: 'step-1', command: 'echo hi' }],
        })

        expect(parsed.command).toBeNull()
        expect(parsed.steps).toHaveLength(1)
    })

    it('accepts a transfer-shaped item beyond the public bounds', () => {
        const parsed = runtimeScheduleImportItemSchema.parse({
            ...item,
            name: 'n'.repeat(200),
            expression: '0 3 * * * '.repeat(10).trim(),
            timezone: 't'.repeat(100),
            command: '',
            steps: Array.from({ length: 20 }, (_, index) => ({
                name: `step-${index}`,
                image: `img-${index}`,
                command: '',
                env: { ['VAR_' + index]: 'v'.repeat(20_000) },
                timeoutSeconds: 60,
            })),
            retries: 100,
        })

        expect(parsed.steps).toHaveLength(20)
        expect(parsed.retries).toBe(100)
    })

    it('parses the import output', () => {
        expect(runtimeScheduleImportOutputSchema.parse({ imported: 2 })).toEqual(
            {
                imported: 2,
            }
        )
    })

    it('rejects an empty schedule list', () => {
        expect(() =>
            runtimeScheduleImportInputSchema.parse({
                serviceId: SERVICE_ID,
                schedules: [],
            })
        ).toThrow()
    })

    it('rejects an unknown schedule kind', () => {
        expect(() =>
            runtimeScheduleImportItemSchema.parse({ ...item, kind: 'once' })
        ).toThrow()
    })

    it('parses deployment counts, queue counts and recent deployments', () => {
        expect(
            runtimeDeploymentCountsByStatusOutputSchema.parse({
                byStatus: {
                    pending: 0,
                    awaiting_approval: 0,
                    queued: 1,
                    building: 0,
                    deploying: 0,
                    success: 2,
                    failed: 1,
                    cancelled: 0,
                },
                total: 4,
            }).total
        ).toBe(4)
        expect(
            runtimeDeploymentQueueSummaryOutputSchema.parse({
                queued: 1,
                claimed: 2,
                running: 3,
                dead: 0,
            })
        ).toEqual({ queued: 1, claimed: 2, running: 3, dead: 0 })
        expect(
            runtimeRecentDeploymentsInputSchema.safeParse({ limit: 200 })
                .success
        ).toBe(true)
        expect(
            runtimeRecentDeploymentsInputSchema.safeParse({ limit: 0 }).success
        ).toBe(false)
        const recent = runtimeRecentDeploymentsOutputSchema.parse({
            rows: [
                {
                    id: SERVICE_ID,
                    serviceId: SERVICE_ID,
                    serviceName: 'api',
                    status: 'success',
                    createdAt: new Date('2026-12-16T10:00:00.000Z'),
                    metadata: { imageTag: 'latest' },
                },
            ],
        })
        expect(recent.rows[0]?.createdAt).toBeInstanceOf(Date)
    })

    it('parses deployment SLO windows', () => {
        const window = {
            samples: 10,
            good: 9,
            latencyGood: 8,
            p95Ms: 120.5,
        }
        const parsed = runtimeDeploymentSloOutputSchema.parse({
            rows: [
                {
                    projectId: SERVICE_ID,
                    projectName: 'core',
                    windows: {
                        oneHour: window,
                        sixHours: window,
                        day: window,
                        month: { ...window, p95Ms: null },
                    },
                },
            ],
        })
        expect(parsed.rows[0]?.windows.month.p95Ms).toBeNull()
        expect(
            runtimeDeploymentSloInputSchema.parse({
                now: '2026-12-16T10:00:00.000Z',
            }).now
        ).toBeInstanceOf(Date)
    })

    it('exposes exactly the internal runtime operations', () => {
        expect(Object.keys(runtimeInternalContract)).toEqual([
            'importSchedules',
            'deploymentCountsByStatus',
            'recentDeployments',
            'deploymentQueueSummary',
            'deploymentSlo',
        ])
    })

    it('keeps the peer import off the public router', () => {
        expect(scheduleContract).not.toHaveProperty('importSchedules')
    })
})
