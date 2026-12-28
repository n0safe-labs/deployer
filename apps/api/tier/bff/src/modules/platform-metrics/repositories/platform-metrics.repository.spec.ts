import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { PlatformMetricsRepository } from './platform-metrics.repository'

type SlosOutput = {
    rows: {
        serviceId: string
        projectId: string
        serviceName: string
        windows: {
            oneHour: {
                samples: number
                good: number
                latencyGood: number
                p95Ms: number | null
            }
            sixHours: {
                samples: number
                good: number
                latencyGood: number
                p95Ms: number | null
            }
            day: {
                samples: number
                good: number
                latencyGood: number
                p95Ms: number | null
            }
            month: {
                samples: number
                good: number
                latencyGood: number
                p95Ms: number | null
            }
        }
    }[]
}

const NOW = new Date('2026-12-08T12:00:00.000Z')

const window = (samples: number, good: number, p95Ms: number | null) => ({
    samples,
    good,
    latencyGood: good,
    p95Ms,
})

describe('PlatformMetricsRepository.serviceProbeSlo', () => {
    it('maps health SLO rows to the raw service shape without the database', async () => {
        const output: SlosOutput = {
            rows: [
                {
                    serviceId: 'svc-1',
                    projectId: 'p-1',
                    serviceName: 'web',
                    windows: {
                        oneHour: window(10, 9, 120),
                        sixHours: window(60, 59, 130),
                        day: window(240, 238, 140),
                        month: window(7_200, 7_100, 150),
                    },
                },
                {
                    serviceId: 'svc-2',
                    projectId: 'p-2',
                    serviceName: 'api',
                    windows: {
                        oneHour: window(0, 0, null),
                        sixHours: window(0, 0, null),
                        day: window(0, 0, null),
                        month: window(0, 0, null),
                    },
                },
            ],
        }
        const slo = vi.fn(() => Effect.succeed(output))
        const systemActorEffectFor = vi.fn(() => ({ slo }))

        // The effect must not need a database port.
        const rows = await Effect.runPromise(
            new PlatformMetricsRepository.live()
                .serviceProbeSlo(NOW)
                .pipe(
                    Effect.provideService(ServiceClients, {
                        systemActorEffectFor,
                    } as unknown as ServiceClients['Service']),
                    Effect.provideService(PlatformSecret, {
                        get: () => Effect.succeed('platform-secret'),
                        accepted: () => Effect.succeed([]),
                    } as unknown as PlatformSecret['Service'])
                )
        )

        expect(slo).toHaveBeenCalledWith({ now: NOW })
        expect(systemActorEffectFor).toHaveBeenCalledWith(
            'health',
            expect.anything(),
            expect.any(String)
        )
        expect(rows).toEqual(output.rows)
    })
})
