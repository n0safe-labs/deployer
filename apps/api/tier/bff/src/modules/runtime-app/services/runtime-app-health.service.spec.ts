import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { RuntimeAppHealthHistoryQuery } from '@deployer/bff-contracts/modules/runtime-app'
import type { RuntimeHealthReportRow } from '@deployer/schema/global/health/health'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    currentOrganizationId,
    runWithTenant,
} from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    RuntimeAppHealthRepository,
    type RuntimeAppHealthReportFilter,
    type RuntimeAppHealthRepositoryShape,
} from '../repositories/runtime-app-health.repository'
import {
    mapHealthReportRow,
    type RuntimeAppHealthProbeRow,
    type RuntimeAppHealthReportRow,
} from '../runtime-app-health.model'

import { RuntimeAppHealthService } from './runtime-app-health.service'

const ORG = currentOrganizationId()
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const REPORT_ID = '22222222-2222-4222-8222-222222222222'
const NOW = new Date('2026-12-15T12:00:00.000Z')

const REPORT: RuntimeAppHealthReportRow = {
    ...mapHealthReportRow({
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
        readiness: 'degraded',
        previousReadiness: 'ready',
        transition: 'changed',
        components: [],
        dependencies: [],
        details: null,
        reportedAt: new Date('2026-12-15T11:59:00.000Z'),
        receivedAt: new Date('2026-12-15T11:59:01.000Z'),
    } satisfies RuntimeHealthReportRow),
    organizationId: ORG,
}

const FAILURE = new StorageFailure({ cause: new Error('store down') })

type FailurePoint = 'ownership' | 'reports' | 'probe' | null

function makeService(seed: {
    readonly owned?: boolean
    readonly reports?: readonly RuntimeAppHealthReportRow[]
    readonly probe?: RuntimeAppHealthProbeRow | null
    readonly failOn?: FailurePoint
}) {
    const failOn = seed.failOn ?? null
    const serviceInOrganization = vi.fn(
        (
            _organizationId: string,
            _serviceId: string
        ): Effect.Effect<boolean, StorageFailure> =>
            failOn === 'ownership'
                ? Effect.fail(FAILURE)
                : Effect.succeed(seed.owned ?? true)
    )
    const listReports = vi.fn(
        (
            _input: RuntimeAppHealthReportFilter
        ): Effect.Effect<
            readonly RuntimeAppHealthReportRow[],
            StorageFailure
        > =>
            failOn === 'reports'
                ? Effect.fail(FAILURE)
                : Effect.succeed(seed.reports ?? [])
    )
    const latestProbe = vi.fn(
        (
            _serviceId: string
        ): Effect.Effect<RuntimeAppHealthProbeRow | null, StorageFailure> =>
            failOn === 'probe'
                ? Effect.fail(FAILURE)
                : Effect.succeed(seed.probe ?? null)
    )
    const repository: RuntimeAppHealthRepositoryShape = {
        serviceInOrganization,
        listReports,
        latestProbe,
    }
    const service = new RuntimeAppHealthService.live({ now: () => NOW })
    const run = <A, E>(
        effect: Effect.Effect<A, E, RuntimeAppHealthRepository | DatabasePort>
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(
                    RuntimeAppHealthRepository,
                    repository as never
                ),
                Effect.provideService(DatabasePort, { db: {} } as never)
            )
        )
    return {
        repository,
        service,
        run,
        serviceInOrganization,
        listReports,
        latestProbe,
    }
}

const QUERY: RuntimeAppHealthHistoryQuery = {
    serviceId: SERVICE_ID,
    limit: 50,
}

describe('RuntimeAppHealthService.history', () => {
    it('refuses a service outside the tenant before reading reports or probes', async () => {
        const { service, run, listReports, latestProbe } = makeService({
            owned: false,
        })

        await expect(run(service.history(QUERY))).rejects.toMatchObject({
            _tag: 'RuntimeAppHealthServiceNotFoundError',
            kind: 'not_found',
        })
        expect(listReports).not.toHaveBeenCalled()
        expect(latestProbe).not.toHaveBeenCalled()
    })

    it('reads the tenant from the request context and forwards filters', async () => {
        const { service, run, serviceInOrganization, listReports } =
            makeService({ reports: [REPORT] })

        const page = await runWithTenant('other-org', () =>
            run(
                service.history({
                    serviceId: SERVICE_ID,
                    deploymentId: 'deployment-1',
                    environment: 'production',
                    limit: 10,
                })
            )
        )

        expect(serviceInOrganization).toHaveBeenCalledWith(
            'other-org',
            SERVICE_ID
        )
        expect(listReports).toHaveBeenCalledWith({
            organizationId: 'other-org',
            serviceId: SERVICE_ID,
            deploymentId: 'deployment-1',
            environment: 'production',
            limit: 10,
        })
        expect(page.reports).toEqual([])
        expect(page.state).toBe('unknown')
        expect(page.source).toBe('none')
    })

    it('merges reports and probe, with the latest report winning', async () => {
        const { service, run } = makeService({
            reports: [REPORT],
            probe: {
                status: 'healthy',
                checkedAt: new Date('2026-12-15T11:59:30.000Z'),
            },
        })

        const page = await run(service.history(QUERY))

        expect(page.state).toBe('degraded')
        expect(page.source).toBe('report')
        expect(page.latestReport?.id).toBe(REPORT_ID)
        expect(page.latestProbe).toEqual({
            status: 'healthy',
            checkedAt: '2026-12-15T11:59:30.000Z',
            source: 'probe',
        })
        expect(page.deploymentId).toBe('deployment-1')
        expect(page.environment).toBe('production')
        expect(page.generatedAt).toBe(NOW.toISOString())
    })

    it('uses a probe alone as ready while still reporting no latest report', async () => {
        const { service, run } = makeService({
            probe: {
                status: 'healthy',
                checkedAt: new Date('2026-12-15T11:58:00.000Z'),
            },
        })

        const page = await run(
            service.history({
                serviceId: SERVICE_ID,
                deploymentId: 'deployment-1',
                environment: 'production',
                limit: 50,
            })
        )

        expect(page.state).toBe('ready')
        expect(page.source).toBe('probe')
        expect(page.latestReport).toBeNull()
        expect(page.deploymentId).toBe('deployment-1')
        expect(page.environment).toBe('production')
    })

    it('stays unknown/source none when neither reports nor probe exist', async () => {
        const { service, run } = makeService({})

        const page = await run(service.history(QUERY))

        expect(page.state).toBe('unknown')
        expect(page.source).toBe('none')
        expect(page.latestReport).toBeNull()
        expect(page.latestProbe).toEqual({
            status: 'unknown',
            checkedAt: null,
            source: 'none',
        })
        expect(page.deploymentId).toBe('')
        expect(page.environment).toBe('')
    })

    it.each<FailurePoint>(['ownership', 'reports', 'probe'])(
        'maps a %s store failure to a typed unavailable error',
        async (failOn) => {
            const { service, run } = makeService({ failOn })

            await expect(run(service.history(QUERY))).rejects.toMatchObject({
                _tag: 'RuntimeAppHealthUnavailableError',
                kind: 'dependency_missing',
            })
        }
    )
})
