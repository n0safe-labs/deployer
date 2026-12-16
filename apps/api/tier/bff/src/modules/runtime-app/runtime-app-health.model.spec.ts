import { describe, expect, it } from 'vitest'

import type { RuntimeHealthReportRow } from '@deployer/schema/global/health/health'

import {
    filterHealthRowsForOrganization,
    mapHealthReportRow,
    mapProbeStatus,
    toHealthHistoryPage,
    type RuntimeAppHealthReportRow,
} from './runtime-app-health.model'

const ORG = '00000000-0000-4000-8000-000000000001'
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const REPORT_ID = '22222222-2222-4222-8222-222222222222'
const NOW = new Date('2026-12-15T12:00:00.000Z')

const dbRow = (
    overrides: Partial<RuntimeHealthReportRow> = {}
): RuntimeHealthReportRow => ({
    id: REPORT_ID,
    organizationId: ORG,
    projectId: null,
    serviceId: SERVICE_ID,
    deploymentId: 'deployment-1',
    environmentId: null,
    environment: 'production',
    nodeId: null,
    runner: 'node-agent',
    liveness: 'alive',
    readiness: 'ready',
    previousReadiness: 'not_ready',
    transition: 'changed',
    components: [{ name: 'http', liveness: 'alive', readiness: 'ready' }],
    dependencies: [{ name: 'db', status: 'healthy' }],
    details: { note: 'ok' },
    reportedAt: new Date('2026-12-15T11:59:00.000Z'),
    receivedAt: new Date('2026-12-15T11:59:01.000Z'),
    ...overrides,
})

const reportRow = (
    overrides: Partial<RuntimeAppHealthReportRow> = {}
): RuntimeAppHealthReportRow => ({
    ...mapHealthReportRow(dbRow()),
    organizationId: ORG,
    ...overrides,
})

describe('mapHealthReportRow', () => {
    it('maps camelCase fields, ISO timestamps and valid jsonb arrays', () => {
        const report = mapHealthReportRow(dbRow())

        expect(report.id).toBe(REPORT_ID)
        expect(report.serviceId).toBe(SERVICE_ID)
        expect(report.deploymentId).toBe('deployment-1')
        expect(report.environment).toBe('production')
        expect(report.liveness).toBe('alive')
        expect(report.readiness).toBe('ready')
        expect(report.previousReadiness).toBe('not_ready')
        expect(report.transition).toBe('changed')
        expect(report.components).toEqual([
            { name: 'http', liveness: 'alive', readiness: 'ready' },
        ])
        expect(report.dependencies).toEqual([{ name: 'db', status: 'healthy' }])
        expect(report.details).toEqual({ note: 'ok' })
        expect(report.reportedAt).toBe('2026-12-15T11:59:00.000Z')
        expect(report.receivedAt).toBe('2026-12-15T11:59:01.000Z')
    })

    it('drops corrupt jsonb entries and degrades unknown enums honestly', () => {
        const report = mapHealthReportRow(
            dbRow({
                liveness: 'bogus',
                readiness: 'bogus',
                previousReadiness: 'bogus',
                transition: 'bogus',
                components: [{ name: 'bad' }],
                dependencies: ['nope'],
                details: ['not-a-record'],
            })
        )

        expect(report.liveness).toBe('unknown')
        expect(report.readiness).toBe('unknown')
        expect(report.previousReadiness).toBeNull()
        expect(report.transition).toBe('first')
        expect(report.components).toEqual([])
        expect(report.dependencies).toEqual([])
        expect(report.details).toBeNull()
    })
})

describe('filterHealthRowsForOrganization', () => {
    it('drops foreign tenant rows', () => {
        const rows = [reportRow(), reportRow({ organizationId: 'foreign-org' })]
        const owned = filterHealthRowsForOrganization(rows, ORG)
        expect(owned).toHaveLength(1)
        expect(owned[0]?.organizationId).toBe(ORG)
    })
})

describe('mapProbeStatus', () => {
    it('maps probe statuses to readiness states', () => {
        expect(mapProbeStatus('healthy')).toBe('ready')
        expect(mapProbeStatus('unhealthy')).toBe('not_ready')
        expect(mapProbeStatus('unknown')).toBe('unknown')
        expect(mapProbeStatus('starting')).toBe('unknown')
    })
})

describe('toHealthHistoryPage', () => {
    const pageInput = {
        serviceId: SERVICE_ID,
        deploymentId: 'deployment-1',
        environment: 'production',
        limit: 50,
        now: NOW,
    }

    it('stays unknown with no reports and no probe', () => {
        const page = toHealthHistoryPage({
            ...pageInput,
            deploymentId: '',
            environment: '',
            rows: [],
            probe: null,
        })

        expect(page.state).toBe('unknown')
        expect(page.source).toBe('none')
        expect(page.latestReport).toBeNull()
        expect(page.latestProbe).toEqual({
            status: 'unknown',
            checkedAt: null,
            source: 'none',
        })
        expect(page.reports).toEqual([])
        expect(page.nextCursor).toBeNull()
        expect(page.truncated).toBe(false)
        expect(page.generatedAt).toBe(NOW.toISOString())
    })

    it('uses a healthy probe only when no report exists', () => {
        const page = toHealthHistoryPage({
            ...pageInput,
            rows: [],
            probe: {
                status: 'healthy',
                checkedAt: new Date('2026-12-15T11:58:00.000Z'),
            },
        })

        expect(page.state).toBe('ready')
        expect(page.source).toBe('probe')
        expect(page.latestReport).toBeNull()
        expect(page.latestProbe).toEqual({
            status: 'healthy',
            checkedAt: '2026-12-15T11:58:00.000Z',
            source: 'probe',
        })
        expect(page.deploymentId).toBe('deployment-1')
        expect(page.environment).toBe('production')
    })

    it('lets a report override the probe and keeps the probe alongside it', () => {
        const page = toHealthHistoryPage({
            ...pageInput,
            rows: [reportRow({ readiness: 'not_ready' })],
            probe: { status: 'healthy', checkedAt: NOW },
        })

        expect(page.state).toBe('not_ready')
        expect(page.source).toBe('report')
        expect(page.latestReport?.id).toBe(REPORT_ID)
        expect(page.latestProbe.status).toBe('healthy')
        expect(page.latestProbe.source).toBe('probe')
    })

    it('preserves transition history order and slices to the limit', () => {
        const newest = reportRow({
            id: '33333333-3333-4333-8333-333333333333',
            reportedAt: '2026-12-15T11:59:00.000Z',
            transition: 'unchanged',
            previousReadiness: 'ready',
        })
        const older = reportRow({
            id: '44444444-4444-4444-8444-444444444444',
            reportedAt: '2026-12-15T11:58:00.000Z',
            transition: 'first',
            previousReadiness: null,
        })
        const oldest = reportRow({
            id: '55555555-5555-4555-8555-555555555555',
            reportedAt: '2026-12-15T11:57:00.000Z',
            transition: 'changed',
        })

        const page = toHealthHistoryPage({
            ...pageInput,
            rows: [newest, older, oldest],
            probe: null,
            limit: 2,
        })

        expect(page.reports.map((report) => report.id)).toEqual([
            newest.id,
            older.id,
        ])
        expect(page.reports.map((report) => report.transition)).toEqual([
            'unchanged',
            'first',
        ])
        expect(page.latestReport?.id).toBe(newest.id)
        expect(page.reports[0]).not.toHaveProperty('organizationId')
    })
})
