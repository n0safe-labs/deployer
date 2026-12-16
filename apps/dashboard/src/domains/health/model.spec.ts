import { describe, expect, it } from 'vitest'

import type { RuntimeAppHealthHistory } from '@deployer/bff-contracts'

import {
    healthHistoryRows,
    healthTransitionCounts,
    healthVerdict,
    mapProbeStatus,
    type HealthReport,
} from './model'

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'

const report = (overrides: Partial<HealthReport> = {}): HealthReport => ({
    id: '22222222-2222-4222-8222-222222222222',
    serviceId: SERVICE_ID,
    deploymentId: 'deployment-1',
    environment: 'production',
    environmentId: null,
    runner: 'node-agent',
    liveness: 'alive',
    readiness: 'ready',
    transition: 'first',
    previousReadiness: null,
    components: [
        { name: 'http', liveness: 'alive', readiness: 'ready' },
        { name: 'worker', liveness: 'alive', readiness: 'ready' },
    ],
    dependencies: [{ name: 'db', status: 'healthy' }],
    details: null,
    reportedAt: '2026-12-15T11:59:00.000Z',
    receivedAt: '2026-12-15T11:59:01.000Z',
    ...overrides,
})

const page = (
    overrides: Partial<RuntimeAppHealthHistory> = {}
): RuntimeAppHealthHistory => ({
    serviceId: SERVICE_ID,
    deploymentId: 'deployment-1',
    environment: 'production',
    state: 'unknown',
    source: 'none',
    latestReport: null,
    latestProbe: { status: 'unknown', checkedAt: null, source: 'none' },
    reports: [],
    nextCursor: null,
    truncated: false,
    generatedAt: '2026-12-15T12:00:00.000Z',
    ...overrides,
})

describe('healthHistoryRows', () => {
    it('projects rows in history order with component and dependency counts', () => {
        const newer = report({
            id: '33333333-3333-4333-8333-333333333333',
            reportedAt: '2026-12-15T11:59:00.000Z',
            transition: 'changed',
            previousReadiness: 'not_ready',
        })
        const older = report({
            id: '44444444-4444-4444-8444-444444444444',
            reportedAt: '2026-12-15T11:58:00.000Z',
            transition: 'first',
        })

        const rows = healthHistoryRows(page({ reports: [newer, older] }))

        expect(rows).toEqual([
            {
                id: newer.id,
                readiness: 'ready',
                transition: 'changed',
                previousReadiness: 'not_ready',
                liveness: 'alive',
                runner: 'node-agent',
                reportedAt: '2026-12-15T11:59:00.000Z',
                componentCount: 2,
                dependencyCount: 1,
            },
            {
                id: older.id,
                readiness: 'ready',
                transition: 'first',
                previousReadiness: null,
                liveness: 'alive',
                runner: 'node-agent',
                reportedAt: '2026-12-15T11:58:00.000Z',
                componentCount: 2,
                dependencyCount: 1,
            },
        ])
    })
})

describe('mapProbeStatus', () => {
    it('maps probe statuses without inventing readiness', () => {
        expect(mapProbeStatus('healthy')).toBe('ready')
        expect(mapProbeStatus('unhealthy')).toBe('not_ready')
        expect(mapProbeStatus('starting')).toBe('unknown')
        expect(mapProbeStatus('unknown')).toBe('unknown')
    })
})

describe('healthVerdict', () => {
    it('never shows a missing probe and missing report as healthy', () => {
        const verdict = healthVerdict(page())

        expect(verdict.state).toBe('unknown')
        expect(verdict.source).toBe('none')
        expect(verdict.tone).toBe('idle')
        expect(verdict.healthy).toBe(false)
        expect(verdict.honestUnknown).toBe(true)
        expect(verdict.detailKey).toBe('no-evidence')
    })

    it('shows a ready report as live and healthy', () => {
        const latest = report()
        const verdict = healthVerdict(
            page({
                state: 'ready',
                source: 'report',
                latestReport: latest,
                reports: [latest],
            })
        )

        expect(verdict.tone).toBe('live')
        expect(verdict.healthy).toBe(true)
        expect(verdict.honestUnknown).toBe(false)
        expect(verdict.detailKey).toBe('ready-report')
    })

    it('shows a probe-only ready answer as healthy with probe wording', () => {
        const verdict = healthVerdict(
            page({
                state: 'ready',
                source: 'probe',
                latestProbe: {
                    status: 'healthy',
                    checkedAt: '2026-12-15T11:58:00.000Z',
                    source: 'probe',
                },
            })
        )

        expect(verdict.tone).toBe('live')
        expect(verdict.healthy).toBe(true)
        expect(verdict.detailKey).toBe('ready-probe')
    })

    it('keeps a ready state without evidence untrusted', () => {
        const verdict = healthVerdict(page({ state: 'ready', source: 'none' }))

        expect(verdict.healthy).toBe(false)
        expect(verdict.honestUnknown).toBe(true)
        expect(verdict.tone).toBe('idle')
    })

    it('maps degraded and not_ready to non-healthy tones', () => {
        const degraded = healthVerdict(
            page({ state: 'degraded', source: 'report' })
        )
        const notReady = healthVerdict(
            page({ state: 'not_ready', source: 'probe' })
        )

        expect(degraded).toMatchObject({
            tone: 'motion',
            healthy: false,
            honestUnknown: false,
            detailKey: 'degraded',
        })
        expect(notReady).toMatchObject({
            tone: 'fault',
            healthy: false,
            honestUnknown: false,
            detailKey: 'not-ready',
        })
    })

    it('keeps an unknown state with a source honestly unknown', () => {
        const verdict = healthVerdict(
            page({ state: 'unknown', source: 'probe' })
        )

        expect(verdict.tone).toBe('unknown')
        expect(verdict.healthy).toBe(false)
        expect(verdict.honestUnknown).toBe(true)
        expect(verdict.detailKey).toBe('status-unknown')
    })
})

describe('healthTransitionCounts', () => {
    it('counts each transition across the history', () => {
        const reports = [
            report({ transition: 'changed' }),
            report({ transition: 'first' }),
            report({ transition: 'unchanged' }),
            report({ transition: 'unchanged' }),
        ]

        expect(healthTransitionCounts(page({ reports }))).toEqual({
            first: 1,
            changed: 1,
            unchanged: 2,
        })
    })
})
