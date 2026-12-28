import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { OperationalReportRepository } from '../repositories/operational-report.repository'
import { UsageClientsPort } from '../usage.clients.port'

import { UsageService } from './usage.service'

const PROJECT = '11111111-1111-4111-8111-111111111111'
const SERVICE = '22222222-2222-4222-8222-222222222222'

function metricPage() {
    return {
        data: [{ timestamp: '2026-01-01T00:00:00.000Z', deploymentsCount: 2 }],
        breakdown: [{ key: 'Platform', deploymentsCount: 2, rollbackCount: 1 }],
    }
}

function meteringRead(sampleCount: number) {
    return {
        range: '30d',
        resolution: 'day',
        buckets:
            sampleCount === 0
                ? []
                : [
                      {
                          resolution: 'day',
                          bucketStart: '2026-01-01T00:00:00.000Z',
                          bucketEnd: '2026-01-02T00:00:00.000Z',
                          projectId: PROJECT,
                          projectName: 'Platform',
                          serviceId: SERVICE,
                          serviceName: 'api',
                          environment: 'production',
                          cpuCoreSeconds: 7200,
                          memoryByteSeconds: 1024 ** 3 * 3600,
                          networkRxBytes: 1,
                          networkTxBytes: 2048,
                          blockReadBytes: 0,
                          blockWriteBytes: 0,
                          runningReplicasMax: 1,
                          sampleCount,
                          storageBytesMax: 4096,
                      },
                  ],
        totals: {
            cpuHours: 2,
            memoryGibHours: 1,
            egressBytes: 2048,
            storageBytes: 4096,
            runningReplicas: 1,
        },
        sampleCount,
        generatedAt: '2026-01-02T00:00:00.000Z',
    }
}

function makeService(sampleCount: number) {
    const analytics = {
        getDeploymentMetrics: vi.fn(() => Effect.succeed(metricPage())),
        listReports: vi.fn(() =>
            Effect.succeed({ data: [], meta: { total: 0 } })
        ),
        listReportConfigs: vi.fn(() =>
            Effect.succeed({ data: [], meta: { total: 0 } })
        ),
    }
    const runtime = {
        get: vi.fn(() => Effect.succeed(meteringRead(sampleCount))),
    }
    const project = {
        list: vi.fn(() =>
            Effect.succeed({
                data: [{ id: PROJECT, name: 'Platform' }],
                meta: { total: 1, limit: 100, offset: 0 },
            })
        ),
    }
    const port = {
        bindEffect: (name: string) =>
            name === 'identity'
                ? analytics
                : name === 'runtime'
                  ? runtime
                  : project,
    }
    const service = new UsageService.live()
    const operational = {
        list: vi.fn(() => Effect.succeed([])),
    }
    const run = <A, E>(
        effect: Effect.Effect<
            A,
            E,
            UsageClientsPort
            | OperationalReportRepository
            | ServiceClients
            | PlatformSecret
        >
    ) =>
        Effect.runPromise(
            effect.pipe(
                Effect.provideService(UsageClientsPort, port as never),
                Effect.provideService(
                    OperationalReportRepository,
                    operational as never
                ),
                Effect.provideService(ServiceClients, {} as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never)
            )
        )
    return { service, run }
}

describe('UsageService metering integration', () => {
    it('fills CPU, memory, egress and storage from metering when samples exist', async () => {
        const { service, run } = makeService(60)

        const screen = await run(service.screen('30d', false))

        expect(screen.figures).toMatchObject({
            cpuHours: 2,
            memoryGibHours: 1,
            egressBytes: 2048,
            releases: 2,
        })
        expect(screen.groups[0]).toMatchObject({
            key: 'Platform',
            cpuHours: 2,
            memoryGibHours: 1,
            egressBytes: 2048,
            storageBytes: 4096,
            releases: 2,
            rollbacks: 1,
        })
    })

    it('keeps the measured figures null when no sample answered', async () => {
        const { service, run } = makeService(0)

        const screen = await run(service.screen('30d', false))

        expect(screen.figures.cpuHours).toBeNull()
        expect(screen.figures.memoryGibHours).toBeNull()
        expect(screen.figures.egressBytes).toBeNull()
        expect(screen.groups[0]).toMatchObject({
            key: 'Platform',
            cpuHours: null,
            releases: 2,
        })
    })
})
