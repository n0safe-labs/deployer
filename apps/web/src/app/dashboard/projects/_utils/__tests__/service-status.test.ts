import { describe, expect, it } from 'vitest'

import { deriveServiceStatus } from '../service-status'

describe('deriveServiceStatus', () => {
    it('says why it cannot answer yet', () => {
        expect(deriveServiceStatus({ deploymentsLoaded: false })).toEqual({
            status: 'unknown',
            reason: 'Deployment list has not loaded yet',
        })
        expect(
            deriveServiceStatus({ deployments: [], deploymentsLoaded: true })
        ).toEqual({ status: 'unknown', reason: 'No deployment loaded' })
    })

    it('reads in-flight deployment states as deploying', () => {
        for (const status of ['queued', 'building', 'deploying']) {
            expect(
                deriveServiceStatus({
                    deployments: [{ status }],
                    deploymentsLoaded: true,
                }).status
            ).toBe('deploying')
        }
    })

    it('reads a successful deployment as running', () => {
        expect(
            deriveServiceStatus({
                deployments: [{ status: 'success' }],
                deploymentsLoaded: true,
                serviceActive: true,
            })
        ).toEqual({
            status: 'running',
            reason: 'Last deployment succeeded',
        })
    })

    it('does not call a disabled service running', () => {
        expect(
            deriveServiceStatus({
                deployments: [{ status: 'success' }],
                deploymentsLoaded: true,
                serviceActive: false,
            })
        ).toEqual({ status: 'stopped', reason: 'Service is disabled' })
    })

    it('reports failed and cancelled deployments honestly', () => {
        const failed = deriveServiceStatus({
            deployments: [{ status: 'failed' }],
            deploymentsLoaded: true,
        })
        expect(failed.status).toBe('failed')

        const cancelled = deriveServiceStatus({
            deployments: [{ status: 'cancelled' }],
            deploymentsLoaded: true,
        })
        expect(cancelled.status).toBe('stopped')
        expect(cancelled.reason).toBe('Last deployment was cancelled')
    })

    it('uses the newest row, not the row order', () => {
        const report = deriveServiceStatus({
            deployments: [
                { status: 'failed', createdAt: '2026-01-01T00:00:00Z' },
                { status: 'success', createdAt: '2026-01-03T00:00:00Z' },
            ],
            deploymentsLoaded: true,
        })

        expect(report.status).toBe('running')
    })

    it('names an unrecognised status instead of guessing', () => {
        expect(
            deriveServiceStatus({
                deployments: [{ status: 'exploded' }],
                deploymentsLoaded: true,
            })
        ).toEqual({
            status: 'unknown',
            reason: 'Unrecognised deployment status "exploded"',
        })
    })
})
