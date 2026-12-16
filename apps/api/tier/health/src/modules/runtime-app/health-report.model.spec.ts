import { describe, expect, it } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'
import type { RuntimeHealthReportRow } from '@deployer/schema/global/health/health'

import {
    decodeHealthReportCursor,
    encodeHealthReportCursor,
    nextTransition,
    summarizeHealthReport,
    toHealthHistoryPage,
    toRuntimeHealthReport,
    type RuntimeHealthComponent,
} from './health-report.model'

const ENV_ID = '00000000-0000-4000-8000-000000000002'
const NOW = new Date('2026-12-15T10:00:00.000Z')

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'health',
    sub: 'wl_1',
    serviceId: 'svc_1',
    deploymentId: 'dep_1',
    node: 'node_a',
    projectId: 'prj_1',
    organizationId: 'org_1',
    environment: 'production',
    environmentId: ENV_ID,
    scopes: ['health.read', 'health.report'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

function component(
    overrides: Partial<RuntimeHealthComponent> = {}
): RuntimeHealthComponent {
    return {
        name: 'api',
        liveness: 'alive',
        readiness: 'ready',
        ...overrides,
    }
}

function row(
    overrides: Partial<RuntimeHealthReportRow> = {}
): RuntimeHealthReportRow {
    return {
        id: 'rep_0001',
        organizationId: 'org_1',
        projectId: 'prj_1',
        serviceId: 'svc_1',
        deploymentId: 'dep_1',
        environmentId: ENV_ID,
        environment: 'production',
        nodeId: 'node_a',
        runner: 'node-agent',
        liveness: 'alive',
        readiness: 'ready',
        previousReadiness: null,
        transition: 'first',
        components: [component()],
        dependencies: [],
        details: null,
        reportedAt: NOW,
        receivedAt: NOW,
        ...overrides,
    }
}

describe('health report summary', () => {
    it('aggregates alive/ready components into alive/ready', () => {
        expect(
            summarizeHealthReport({
                runner: 'node-agent',
                components: [
                    component({ name: 'api' }),
                    component({ name: 'worker' }),
                ],
            })
        ).toEqual({
            liveness: 'alive',
            readiness: 'ready',
            dependencies: [],
        })
    })

    it('reports dead liveness if any component is dead', () => {
        const summary = summarizeHealthReport({
            runner: 'node-agent',
            components: [
                component({ name: 'api', liveness: 'alive' }),
                component({
                    name: 'worker',
                    liveness: 'dead',
                    readiness: 'not_ready',
                }),
            ],
        })
        expect(summary.liveness).toBe('dead')
        expect(summary.readiness).toBe('not_ready')
    })

    it('keeps liveness unknown when no component is dead but one is unknown', () => {
        expect(
            summarizeHealthReport({
                runner: 'container',
                components: [
                    component({ name: 'api', liveness: 'alive' }),
                    component({ name: 'worker', liveness: 'unknown' }),
                ],
            }).liveness
        ).toBe('unknown')
    })

    it('treats unhealthy dependencies and not_ready components as not_ready', () => {
        expect(
            summarizeHealthReport({
                runner: 'node-agent',
                components: [
                    component({
                        dependencies: [{ name: 'db', status: 'unhealthy' }],
                    }),
                ],
            }).readiness
        ).toBe('not_ready')
        expect(
            summarizeHealthReport({
                runner: 'node-agent',
                components: [component({ readiness: 'not_ready' })],
            }).readiness
        ).toBe('not_ready')
    })

    it('treats degraded/unknown readiness and unknown dependencies as degraded', () => {
        expect(
            summarizeHealthReport({
                runner: 'node-agent',
                components: [component({ readiness: 'degraded' })],
            }).readiness
        ).toBe('degraded')
        expect(
            summarizeHealthReport({
                runner: 'node-agent',
                components: [component({ readiness: 'unknown' })],
            }).readiness
        ).toBe('degraded')
        expect(
            summarizeHealthReport({
                runner: 'node-agent',
                components: [
                    component({
                        dependencies: [{ name: 'cache', status: 'unknown' }],
                    }),
                ],
            }).readiness
        ).toBe('degraded')
    })

    it('dedupes dependencies by name with last occurrence winning in first-seen order', () => {
        const summary = summarizeHealthReport({
            runner: 'node-agent',
            components: [
                component({
                    name: 'api',
                    dependencies: [
                        {
                            name: 'db',
                            status: 'unhealthy',
                            details: { host: 'db-a' },
                        },
                        { name: 'cache', status: 'healthy' },
                    ],
                }),
                component({
                    name: 'worker',
                    dependencies: [
                        { name: 'db', status: 'healthy' },
                        { name: 'queue', status: 'unknown' },
                    ],
                }),
            ],
        })
        expect(summary.dependencies).toEqual([
            { name: 'db', status: 'healthy' },
            { name: 'cache', status: 'healthy' },
            { name: 'queue', status: 'unknown' },
        ])
        expect(summary.readiness).toBe('degraded')
    })

    it('is safe with empty components', () => {
        expect(
            summarizeHealthReport({ runner: 'node-agent', components: [] })
        ).toEqual({
            liveness: 'unknown',
            readiness: 'unknown',
            dependencies: [],
        })
    })
})

describe('health transition classification', () => {
    it('marks first observation when there is no previous readiness', () => {
        expect(nextTransition(null, 'ready')).toEqual({
            transition: 'first',
            previousReadiness: null,
        })
    })

    it('marks unchanged when readiness is equal', () => {
        expect(nextTransition('degraded', 'degraded')).toEqual({
            transition: 'unchanged',
            previousReadiness: 'degraded',
        })
    })

    it('marks changed when readiness differs', () => {
        expect(nextTransition('ready', 'not_ready')).toEqual({
            transition: 'changed',
            previousReadiness: 'ready',
        })
    })
})

describe('health report cursor', () => {
    it('round-trips receivedAt and id through an opaque hrep cursor', () => {
        const cursor = encodeHealthReportCursor(NOW, 'rep_0001')
        expect(cursor.startsWith('hrep_')).toBe(true)
        expect(decodeHealthReportCursor(cursor)).toEqual({
            receivedAt: NOW,
            id: 'rep_0001',
        })
    })

    it.each([
        '',
        'not-a-cursor',
        'hrep_',
        'hrep_!!!',
        `hrep_${Buffer.from('not-json', 'utf8').toString('base64url')}`,
        `hrep_${Buffer.from(JSON.stringify(['nope', 'id']), 'utf8').toString('base64url')}`,
        `hrep_${Buffer.from(JSON.stringify([NOW.toISOString(), '']), 'utf8').toString('base64url')}`,
    ])('rejects malformed cursor %s', (cursor) => {
        expect(decodeHealthReportCursor(cursor)).toBeNull()
    })
})

describe('health report mapping', () => {
    it('maps a stored row to the contract shape', () => {
        const report = toRuntimeHealthReport(
            row({
                readiness: 'degraded',
                previousReadiness: 'ready',
                transition: 'changed',
                components: [component({ name: 'api' })],
                dependencies: [{ name: 'db', status: 'healthy' }],
                details: { note: 'degraded dependency' },
            })
        )
        expect(report).toEqual({
            id: 'rep_0001',
            serviceId: 'svc_1',
            deploymentId: 'dep_1',
            environment: 'production',
            environmentId: ENV_ID,
            runner: 'node-agent',
            liveness: 'alive',
            readiness: 'degraded',
            transition: 'changed',
            previousReadiness: 'ready',
            components: [component({ name: 'api' })],
            dependencies: [{ name: 'db', status: 'healthy' }],
            details: { note: 'degraded dependency' },
            reportedAt: NOW.toISOString(),
            receivedAt: NOW.toISOString(),
        })
    })

    it('maps non-record details to null and tolerates corrupt component arrays', () => {
        const report = toRuntimeHealthReport(
            row({
                components: 'bad' as unknown as unknown[],
                dependencies: null as unknown as unknown[],
                details: 'secret',
            })
        )
        expect(report.components).toEqual([])
        expect(report.dependencies).toEqual([])
        expect(report.details).toBeNull()
    })
})

describe('health history page', () => {
    it('is honest unknown/none with no probe and no reports', () => {
        const page = toHealthHistoryPage({
            claims,
            reports: [],
            latestProbeRow: null,
            query: { limit: 50 },
            now: NOW,
        })
        expect(page).toEqual({
            serviceId: 'svc_1',
            deploymentId: 'dep_1',
            environment: 'production',
            state: 'unknown',
            source: 'none',
            latestReport: null,
            latestProbe: {
                status: 'unknown',
                checkedAt: null,
                source: 'none',
            },
            reports: [],
            nextCursor: null,
            truncated: false,
            generatedAt: NOW.toISOString(),
        })
    })

    it('maps probe-only states honestly', () => {
        const checkedAt = new Date('2026-12-15T09:00:00.000Z')
        expect(
            toHealthHistoryPage({
                claims,
                reports: [],
                latestProbeRow: { status: 'healthy', checkedAt },
                query: { limit: 50 },
                now: NOW,
            })
        ).toMatchObject({
            state: 'ready',
            source: 'probe',
            latestReport: null,
            latestProbe: {
                status: 'healthy',
                checkedAt: checkedAt.toISOString(),
                source: 'probe',
            },
        })
        expect(
            toHealthHistoryPage({
                claims,
                reports: [],
                latestProbeRow: { status: 'unhealthy', checkedAt },
                query: { limit: 50 },
                now: NOW,
            }).state
        ).toBe('not_ready')
        expect(
            toHealthHistoryPage({
                claims,
                reports: [],
                latestProbeRow: { status: 'starting', checkedAt },
                query: { limit: 50 },
                now: NOW,
            }).state
        ).toBe('unknown')
        expect(
            toHealthHistoryPage({
                claims,
                reports: [],
                latestProbeRow: { status: 'unknown', checkedAt },
                query: { limit: 50 },
                now: NOW,
            }).state
        ).toBe('unknown')
    })

    it('prefers the latest report over the probe for state and source', () => {
        const checkedAt = new Date('2026-12-15T09:00:00.000Z')
        const page = toHealthHistoryPage({
            claims,
            reports: [
                row({
                    id: 'rep_0002',
                    readiness: 'degraded',
                    previousReadiness: 'ready',
                    transition: 'changed',
                    reportedAt: new Date('2026-12-15T09:30:00.000Z'),
                    receivedAt: new Date('2026-12-15T09:31:00.000Z'),
                }),
            ],
            latestProbeRow: { status: 'healthy', checkedAt },
            query: { limit: 50 },
            now: NOW,
        })
        expect(page.state).toBe('degraded')
        expect(page.source).toBe('report')
        expect(page.latestReport?.id).toBe('rep_0002')
        expect(page.latestProbe).toEqual({
            status: 'healthy',
            checkedAt: checkedAt.toISOString(),
            source: 'probe',
        })
        expect(page.reports).toHaveLength(1)
    })

    it('returns the first limit rows and a cursor of the oldest returned row when truncated', () => {
        const rows = [3, 2, 1].map((index) =>
            row({
                id: `rep_000${String(index)}`,
                receivedAt: new Date(NOW.getTime() - (3 - index) * 1000),
            })
        )
        const page = toHealthHistoryPage({
            claims,
            reports: rows,
            latestProbeRow: null,
            query: { limit: 2 },
            now: NOW,
        })
        expect(page.reports.map((report) => report.id)).toEqual([
            'rep_0003',
            'rep_0002',
        ])
        expect(page.truncated).toBe(true)
        expect(page.latestReport?.id).toBe('rep_0003')
        expect(page.nextCursor).not.toBeNull()
        expect(decodeHealthReportCursor(page.nextCursor ?? '')).toEqual({
            receivedAt: rows[1]?.receivedAt,
            id: 'rep_0002',
        })
    })

    it('does not truncate or emit a cursor when all rows fit', () => {
        const page = toHealthHistoryPage({
            claims,
            reports: [row({ id: 'rep_0001' })],
            latestProbeRow: null,
            query: { limit: 1 },
            now: NOW,
        })
        expect(page.truncated).toBe(false)
        expect(page.nextCursor).toBeNull()
    })
})
