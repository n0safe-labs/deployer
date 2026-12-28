import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { InboxIncident } from '@deployer/bff-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { AttentionClientsPort } from '../../attention/attention.clients.port'
import { IncidentRepository } from '../../inbox/repositories/incident.repository'
import { IncidentService } from '../../inbox/services/incident/incident.service'
import { PlatformMetricsRepository } from '../../platform-metrics/repositories/platform-metrics.repository'
import { OperationalReportRepository } from '../repositories/operational-report.repository'
import { UsageClientsPort } from '../usage.clients.port'

import { UsageService } from './usage.service'

import type {
    NewOperationalReport,
    OperationalReportRepositoryShape,
    OperationalReportView,
} from '../repositories/operational-report.repository'

const INCIDENT_ID = 'service:11111111-1111-4111-8111-111111111111@1764547200000'

const incident = (overrides: Partial<InboxIncident> = {}): InboxIncident => ({
    id: INCIDENT_ID,
    key: 'service:11111111-1111-4111-8111-111111111111',
    resourceType: 'service',
    resourceId: '11111111-1111-4111-8111-111111111111',
    serviceId: '11111111-1111-4111-8111-111111111111',
    severity: 'blocking',
    state: 'resolved',
    title: 'service.down on api',
    openedAt: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    closedAt: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
    ownerId: null,
    acknowledgedAt: null,
    noteCount: 2,
    channelCount: 1,
    notifyCount: 1,
    ...overrides,
})

function makeRepository() {
    const rows: OperationalReportView[] = []
    let next = 1
    const insert = vi.fn((input: NewOperationalReport) => {
        const row: OperationalReportView = {
            id: `00000000-0000-4000-8000-${String(next).padStart(12, '0')}`,
            kind: input.kind,
            format: input.format,
            status: input.status,
            title: input.title,
            periodStart: input.periodStart.toISOString(),
            periodEnd: input.periodEnd.toISOString(),
            content: input.content,
            sizeBytes: input.sizeBytes,
            generatedBy: input.generatedBy,
            error: input.error,
            createdAt: new Date().toISOString(),
        }
        next += 1
        rows.unshift(row)
        return Effect.succeed(row)
    })
    const repository: OperationalReportRepositoryShape = {
        list: vi.fn(() => Effect.succeed([...rows])),
        find: vi.fn((id: string) =>
            Effect.succeed(rows.find((row) => row.id === id) ?? null)
        ),
        insert,
        delete: vi.fn((id: string) => {
            const index = rows.findIndex((row) => row.id === id)
            if (index < 0) return Effect.succeed(false)
            rows.splice(index, 1)
            return Effect.succeed(true)
        }),
    }
    return { repository, rows, insert }
}

function makeService(input: {
    readonly serviceRows?: readonly unknown[]
    readonly projectRows?: readonly unknown[]
    readonly sloFailure?: unknown
    readonly incidents?: readonly InboxIncident[]
    readonly listFailure?: unknown
}) {
    const repository = makeRepository()
    const serviceProbeSlo = vi.fn(() =>
        input.sloFailure === undefined
            ? Effect.succeed(input.serviceRows ?? [])
            : Effect.fail(input.sloFailure)
    )
    const projectDeploymentSlo = vi.fn(() =>
        Effect.succeed(input.projectRows ?? [])
    )
    const platform = { serviceProbeSlo, projectDeploymentSlo } as never
    const list = vi.fn(() =>
        input.listFailure === undefined
            ? Effect.succeed({
                  items: input.incidents ?? [],
                  meta: {
                      total: (input.incidents ?? []).length,
                      limit: 100,
                      offset: 0,
                      hasMore: false,
                  },
                  notChecked: ['audit' as const],
                  generatedAt: new Date().toISOString(),
              })
            : Effect.fail(input.listFailure)
    )
    const analytics = {
        generateReport: vi.fn(() =>
            Effect.succeed({
                reportId: 'identity-report',
                status: 'completed' as const,
                message: 'stored',
            })
        ),
        getReportContent: vi.fn(() => Effect.fail(new Error('should not ask'))),
        getDeploymentMetrics: vi.fn(() =>
            Effect.succeed({ data: [], breakdown: [] })
        ),
        listReports: vi.fn(() => Effect.succeed({ data: [], meta: {} })),
        listReportConfigs: vi.fn(() => Effect.succeed({ data: [], meta: {} })),
    }
    const runtime = { get: vi.fn(() => Effect.succeed(null)) }
    const project = {
        list: vi.fn(() => Effect.succeed({ data: [], meta: {} })),
    }
    // An operational generation must never touch identity; the throw proves it.
    // `screen` does read the identity analytics legs, so those are answered here.
    const port = {
        bindEffect: (name: string) => {
            if (name === 'identity') return analytics
            if (name === 'runtime') return runtime
            if (name === 'project') return project
            throw new Error(`unexpected ${name}`)
        },
    }
    const service = new UsageService.live()
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            | UsageClientsPort
            | OperationalReportRepository
            | PlatformMetricsRepository
            | IncidentService
            | IncidentRepository
            | AttentionClientsPort
            | PlatformSecret
            | ServiceClients
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(UsageClientsPort, port as never),
                Effect.provideService(
                    OperationalReportRepository,
                    repository.repository as never
                ),
                Effect.provideService(PlatformMetricsRepository, platform),
                Effect.provideService(IncidentService, { list } as never),
                Effect.provideService(IncidentRepository, {} as never),
                Effect.provideService(AttentionClientsPort, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never),
                Effect.provideService(ServiceClients, {} as never)
            )
        )
    return {
        service,
        run,
        repository,
        analytics,
        platform: { serviceProbeSlo, projectDeploymentSlo },
        incidents: { list },
    }
}

describe('UsageService SLO report', () => {
    it('reads the SLO evidence and stores its own rendered content', async () => {
        const { service, run, repository, platform } = makeService({
            serviceRows: [
                {
                    serviceId: '11111111-1111-4111-8111-111111111111',
                    projectId: '22222222-2222-4222-8222-222222222222',
                    serviceName: 'api',
                    windows: {
                        oneHour: {
                            samples: 4,
                            good: 4,
                            latencyGood: 4,
                            p95Ms: 120,
                        },
                        sixHours: {
                            samples: 4,
                            good: 4,
                            latencyGood: 4,
                            p95Ms: 120,
                        },
                        day: {
                            samples: 4,
                            good: 4,
                            latencyGood: 4,
                            p95Ms: 120,
                        },
                        month: {
                            samples: 4,
                            good: 4,
                            latencyGood: 4,
                            p95Ms: 120,
                        },
                    },
                },
            ],
        })

        const answer = await run(
            service.generateReport(
                'user-1',
                {
                    kind: 'slo',
                    range: '30d',
                    format: 'json',
                },
                true
            )
        )

        expect(answer.status).toBe('completed')
        expect(platform.serviceProbeSlo).toHaveBeenCalledTimes(1)
        expect(platform.projectDeploymentSlo).toHaveBeenCalledTimes(1)
        const stored = repository.rows[0]
        if (stored === undefined) throw new Error('the report was not stored')
        expect(stored.kind).toBe('slo')
        expect(stored.content).toContain(
            'service:11111111-1111-4111-8111-111111111111:availability'
        )
        // The report names its own period, not the SLO panel's fixed windows.
        expect(stored.periodStart < stored.periodEnd).toBe(true)
    })

    it('stores a failed report, with the reason, when the SLO source fails', async () => {
        const { service, run, repository } = makeService({
            sloFailure: new Error('health_checks is unavailable'),
        })

        const answer = await run(
            service.generateReport(
                'user-1',
                {
                    kind: 'slo',
                    range: '7d',
                    format: 'csv',
                },
                true
            )
        )

        expect(answer.status).toBe('failed')
        const stored = repository.rows[0]
        expect(stored?.status).toBe('failed')
        expect(stored?.content).toBeNull()
        expect(stored?.error).toContain('health_checks is unavailable')
    })

    it('produces different content for different evidence, never a repeated snapshot', async () => {
        const { service, run, repository, platform } = makeService({
            serviceRows: [],
        })

        await run(
            service.generateReport(
                'user-1',
                {
                    kind: 'slo',
                    range: '7d',
                    format: 'json',
                },
                true
            )
        )
        platform.serviceProbeSlo.mockReturnValueOnce(
            Effect.succeed([
                {
                    serviceId: '11111111-1111-4111-8111-111111111111',
                    projectId: '22222222-2222-4222-8222-222222222222',
                    serviceName: 'api',
                    windows: {
                        oneHour: {
                            samples: 1,
                            good: 0,
                            latencyGood: 0,
                            p95Ms: null,
                        },
                        sixHours: {
                            samples: 1,
                            good: 0,
                            latencyGood: 0,
                            p95Ms: null,
                        },
                        day: {
                            samples: 1,
                            good: 0,
                            latencyGood: 0,
                            p95Ms: null,
                        },
                        month: {
                            samples: 1,
                            good: 0,
                            latencyGood: 0,
                            p95Ms: null,
                        },
                    },
                },
            ])
        )
        await run(
            service.generateReport(
                'user-1',
                {
                    kind: 'slo',
                    range: '7d',
                    format: 'json',
                },
                true
            )
        )

        expect(repository.rows).toHaveLength(2)
        expect(repository.rows[0]?.content).not.toBe(
            repository.rows[1]?.content
        )
        expect(repository.rows[1]?.content).toContain('"objectives": []')
        expect(repository.rows[0]?.content).toContain(':availability')
    })
})

describe('UsageService incident report', () => {
    it('reads the whole ledger, keeps only overlapping incidents and records coverage', async () => {
        const outside = incident({
            id: 'outside',
            openedAt: '2025-01-01T00:00:00.000Z',
            closedAt: '2025-01-01T00:10:00.000Z',
        })
        const { service, run, repository, incidents } = makeService({
            incidents: [incident(), outside],
        })

        const answer = await run(
            service.generateReport(
                'user-1',
                {
                    kind: 'incident',
                    range: '30d',
                    format: 'json',
                },
                true
            )
        )

        expect(answer.status).toBe('completed')
        expect(incidents.list).toHaveBeenCalledWith(
            expect.objectContaining({ since: null, limit: 100, offset: 0 })
        )
        const content = repository.rows[0]?.content ?? ''
        expect(content).toContain(INCIDENT_ID)
        expect(content).not.toContain('"id": "outside"')
        expect(content).toContain('"notChecked":')
        expect(content).toContain('"audit"')
    })

    it('stores a failed report when the ledger cannot be read', async () => {
        const { service, run, repository } = makeService({
            listFailure: new Error('notification_incidents is locked'),
        })

        const answer = await run(
            service.generateReport(
                'user-1',
                {
                    kind: 'incident',
                    range: '30d',
                    format: 'csv',
                },
                true
            )
        )

        expect(answer.status).toBe('failed')
        expect(repository.rows[0]?.error).toContain('notification_incidents')
        expect(repository.rows[0]?.content).toBeNull()
    })
})

describe('UsageService local report lifecycle', () => {
    it('downloads the stored content of a local report', async () => {
        const { service, run, repository } = makeService({ serviceRows: [] })
        await run(
            service.generateReport(
                'user-1',
                {
                    kind: 'slo',
                    range: '7d',
                    format: 'csv',
                },
                true
            )
        )
        const id = repository.rows[0]?.id ?? ''

        const file = await run(service.reportFile(id, true))

        expect(file.mediaType).toContain('text/csv')
        expect(file.text).toBe(repository.rows[0]?.content)
        expect(file.filename).toMatch(/\.csv$/)
    })

    it('refuses to download a failed report instead of returning an empty file', async () => {
        const { service, run, repository } = makeService({
            sloFailure: new Error('no SLO source'),
        })
        await run(
            service.generateReport(
                'user-1',
                {
                    kind: 'slo',
                    range: '7d',
                    format: 'json',
                },
                true
            )
        )
        const id = repository.rows[0]?.id ?? ''

        await expect(run(service.reportFile(id, true))).rejects.toMatchObject({
            _tag: 'UsageReportNotReadyError',
        })
    })

    it('deletes a local report without asking identity', async () => {
        const { service, run, repository } = makeService({ serviceRows: [] })
        await run(
            service.generateReport(
                'user-1',
                {
                    kind: 'slo',
                    range: '7d',
                    format: 'json',
                },
                true
            )
        )
        const id = repository.rows[0]?.id ?? ''

        const answer = await run(service.deleteReport(id, true))

        expect(answer).toEqual({ deleted: true })
        expect(repository.rows).toHaveLength(0)
    })

    it('still sends identity-backed kinds to identity', async () => {
        const { service, run, analytics } = makeService({})

        const answer = await run(
            service.generateReport(
                'user-1',
                {
                    kind: 'usage',
                    range: '30d',
                    format: 'csv',
                },
                true
            )
        )

        expect(answer.reportId).toBe('identity-report')
        expect(analytics.generateReport).toHaveBeenCalledTimes(1)
    })
})

describe('UsageService operational report access', () => {
    it('refuses an operational generation outside the operations roles', async () => {
        const { service, run, repository } = makeService({ serviceRows: [] })

        await expect(
            run(
                service.generateReport(
                    'user-1',
                    { kind: 'incident', range: '30d', format: 'json' },
                    false
                )
            )
        ).rejects.toMatchObject({ _tag: 'Forbidden' })
        expect(repository.rows).toHaveLength(0)
    })

    it('hides the local reports from a non-operator screen', async () => {
        const { service, run, repository } = makeService({ serviceRows: [] })
        await run(
            service.generateReport(
                'user-1',
                { kind: 'slo', range: '7d', format: 'json' },
                true
            )
        )

        const operator = await run(service.screen('30d', true))
        const other = await run(service.screen('30d', false))

        expect(operator.reports.map((report) => report.kind)).toContain('slo')
        expect(other.reports).toEqual([])
        expect(repository.rows).toHaveLength(1)
    })

    it('refuses to download a local report outside the operations roles', async () => {
        const { service, run, repository } = makeService({ serviceRows: [] })
        await run(
            service.generateReport(
                'user-1',
                { kind: 'slo', range: '7d', format: 'json' },
                true
            )
        )
        const id = repository.rows[0]?.id ?? ''

        await expect(run(service.reportFile(id, false))).rejects.toMatchObject({
            _tag: 'Forbidden',
        })
    })
})
