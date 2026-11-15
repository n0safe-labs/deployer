import { describe, expect, it } from 'vitest'

import { deriveRedeployNeed } from '../redeploy-needed'

const SUCCESS = {
    status: 'success',
    createdAt: '2026-11-01T10:00:00.000Z',
    deployCompletedAt: '2026-11-01T10:05:00.000Z',
}

describe('deriveRedeployNeed', () => {
    it('stays hidden until the deployment list settles', () => {
        const report = deriveRedeployNeed({
            service: { updatedAt: '2026-11-02T10:00:00.000Z' },
            deployments: [SUCCESS],
            deploymentsLoaded: false,
        })
        expect(report.needed).toBe(false)
    })

    it('stays hidden when there is no successful deployment', () => {
        const report = deriveRedeployNeed({
            service: { updatedAt: '2026-11-02T10:00:00.000Z' },
            deployments: [
                { status: 'failed', createdAt: '2026-11-01T10:00:00.000Z' },
            ],
            deploymentsLoaded: true,
        })
        expect(report.needed).toBe(false)
        expect(report.reason).toBe('No successful deployment yet')
    })

    it('stays hidden when the service was not edited after the last success', () => {
        const report = deriveRedeployNeed({
            service: { updatedAt: '2026-11-01T09:00:00.000Z' },
            deployments: [SUCCESS],
            deploymentsLoaded: true,
        })
        expect(report.needed).toBe(false)
    })

    it('flags an edit that postdates the last successful deployment', () => {
        const report = deriveRedeployNeed({
            service: { updatedAt: '2026-11-03T08:00:00.000Z' },
            deployments: [SUCCESS],
            deploymentsLoaded: true,
        })
        expect(report.needed).toBe(true)
        if (!report.needed) throw new Error('expected a redeploy')
        expect(report.lastDeployedAt).toBe('2026-11-01T10:05:00.000Z')
        expect(report.editedAt).toBe('2026-11-03T08:00:00.000Z')
        expect(report.reason).toContain('no configuration revision')
    })

    it('uses the newest success when several runs succeeded', () => {
        const report = deriveRedeployNeed({
            service: { updatedAt: '2026-11-02T00:00:00.000Z' },
            deployments: [
                SUCCESS,
                { status: 'success', createdAt: '2026-11-02T10:00:00.000Z' },
            ],
            deploymentsLoaded: true,
        })
        expect(report.needed).toBe(false)
    })

    it('stays hidden while a newer deployment is already in progress', () => {
        const report = deriveRedeployNeed({
            service: { updatedAt: '2026-11-02T10:00:00.000Z' },
            deployments: [
                { status: 'deploying', createdAt: '2026-11-03T10:00:00.000Z' },
                SUCCESS,
            ],
            deploymentsLoaded: true,
        })
        expect(report.needed).toBe(false)
        expect(report.reason).toBe('A deployment is already in progress')
    })

    it('stays hidden on missing or unparseable timestamps', () => {
        expect(
            deriveRedeployNeed({
                service: { updatedAt: 'not-a-date' },
                deployments: [SUCCESS],
                deploymentsLoaded: true,
            }).needed
        ).toBe(false)
        expect(
            deriveRedeployNeed({
                service: null,
                deployments: [SUCCESS],
                deploymentsLoaded: true,
            }).needed
        ).toBe(false)
    })
})
