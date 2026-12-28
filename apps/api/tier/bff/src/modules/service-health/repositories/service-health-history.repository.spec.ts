import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { healthInternalContract } from '@deployer/health-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { verifySystemActorClaim } from '@deployer/shared/core/modules/auth/system-actor/system-actor'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { ServiceClients } from '@deployer/shared/server'

import { ServiceHealthHistoryRepository } from './service-health-history.repository'

const SERVICE_ID = 'ea51d504-a0c0-46a7-a855-3a96ce52b854'
const SECRET = 'platform-secret'

type HistoryOutput = {
    history: {
        checkedAt: Date
        status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
        message: string
        details: unknown
        responseTime: number | null
        environmentId: string | null
    }[]
    day: { status: 'healthy' | 'unhealthy'; count: number }[]
    week: { status: 'healthy' | 'unhealthy'; count: number }[]
    month: { status: 'healthy' | 'unhealthy'; count: number }[]
    latest: {
        checkedAt: Date
        status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
        message: string
        details: unknown
        responseTime: number | null
        environmentId: string | null
    } | null
    config: {
        alertOnFailure: boolean
        alertWebhookUrl: string | null
        alertEmail: string | null
    } | null
    lastFailureAt: Date | null
    lastRecoveryAt: Date | null
    environments: {
        environmentId: string
        environmentName: string | null
        status: 'healthy' | 'unhealthy'
        day: number
        week: number
        month: number
    }[]
    environmentLatest: {
        environmentId: string
        environmentName: string | null
        checkedAt: Date
        status: 'healthy' | 'unhealthy'
        message: string
        details: unknown
        responseTime: number | null
    }[]
}

const probe = (
    checkedAt: string,
    overrides: Partial<HistoryOutput['history'][number]> = {}
): HistoryOutput['history'][number] => ({
    checkedAt: new Date(checkedAt),
    status: 'healthy',
    message: 'HTTP 200',
    details: { httpStatus: 200 },
    responseTime: 12,
    environmentId: null,
    ...overrides,
})

function provideFake<A, E>(
    history: (input: { serviceId: string }) => Effect.Effect<unknown, unknown>,
    secret: string | null = SECRET
) {
    const systemActorEffectFor = vi.fn(
            (_name: string, _contract: unknown, _token: string) => ({ history })
        )
    return (
        effect: Effect.Effect<A, E, ServiceClients | PlatformSecret>
    ): Effect.Effect<A, E> =>
        effect.pipe(
            Effect.provideService(ServiceClients, {
                systemActorEffectFor,
            } as unknown as ServiceClients['Service']),
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed(secret),
                accepted: () => Effect.succeed([]),
            } as unknown as PlatformSecret['Service'])
        )
}

describe('ServiceHealthHistoryRepository', () => {
    it('maps health history, uptime, alerting and environments into the snapshot', async () => {
        const output: HistoryOutput = {
            history: [
                probe('2026-12-08T11:05:00.000Z', {
                    status: 'unhealthy',
                    message: 'connection refused',
                    details: null,
                    responseTime: null,
                    environmentId: 'env-1',
                }),
                probe('2026-12-08T11:00:00.000Z'),
                probe('2026-12-08T10:55:00.000Z'),
            ],
            day: [
                { status: 'healthy', count: 3 },
                { status: 'unhealthy', count: 1 },
            ],
            week: [{ status: 'healthy', count: 10 }],
            month: [],
            latest: probe('2026-12-08T11:05:00.000Z', {
                status: 'unhealthy',
                message: 'connection refused',
                responseTime: null,
            }),
            config: {
                alertOnFailure: true,
                alertWebhookUrl: 'https://hooks.example.test/x',
                alertEmail: '  ',
            },
            lastFailureAt: new Date('2026-12-08T11:05:00.000Z'),
            lastRecoveryAt: null,
            environments: [
                {
                    environmentId: 'env-2',
                    environmentName: 'Production',
                    status: 'healthy',
                    day: 2,
                    week: 2,
                    month: 2,
                },
                {
                    environmentId: 'env-1',
                    environmentName: 'Preview',
                    status: 'unhealthy',
                    day: 1,
                    week: 1,
                    month: 1,
                },
            ],
            environmentLatest: [
                {
                    environmentId: 'env-1',
                    environmentName: 'Preview',
                    checkedAt: new Date('2026-12-08T11:05:00.000Z'),
                    status: 'unhealthy',
                    message: 'connection refused',
                    details: { httpStatus: 502 },
                    responseTime: null,
                },
            ],
        }
        const history = vi.fn(() => Effect.succeed(output))

        const snapshot = await Effect.runPromise(
            new ServiceHealthHistoryRepository.live()
                .read(SERVICE_ID)
                .pipe(provideFake(history))
        )

        expect(history).toHaveBeenCalledWith({ serviceId: SERVICE_ID })
        // Newest-first in, oldest-first out.
        expect(snapshot.history.points.map((point) => point.at)).toEqual([
            '2026-12-08T10:55:00.000Z',
            '2026-12-08T11:00:00.000Z',
            '2026-12-08T11:05:00.000Z',
        ])
        expect(snapshot.history.truncated).toBe(false)
        expect(snapshot.history.points[2]).toMatchObject({
            status: 'unhealthy',
            latencyMs: null,
            httpStatus: null,
        })
        expect(snapshot.uptime.day).toEqual({
            percentage: 75,
            samples: 4,
            state: 'known',
        })
        expect(snapshot.uptime.week).toEqual({
            percentage: 100,
            samples: 10,
            state: 'known',
        })
        expect(snapshot.uptime.month).toEqual({
            percentage: null,
            samples: 0,
            state: 'unknown',
        })
        expect(snapshot.lastProbe).toMatchObject({
            observedAt: '2026-12-08T11:05:00.000Z',
            status: 'unhealthy',
            message: 'connection refused',
        })
        expect(snapshot.alerting).toEqual({
            enabled: true,
            webhookConfigured: true,
            emailConfigured: false,
            lastFailureAt: '2026-12-08T11:05:00.000Z',
            lastRecoveryAt: null,
        })
        // Sorted by environment name; the environment's newest probe rides along.
        expect(snapshot.environments.map((env) => env.environment)).toEqual([
            'Preview',
            'Production',
        ])
        expect(snapshot.environments[0]?.lastProbe).toMatchObject({
            observedAt: '2026-12-08T11:05:00.000Z',
            httpStatus: 502,
        })
        expect(snapshot.environments[1]?.lastProbe).toBeNull()
    })

    it('marks a window truncated when health returns more than the limit', async () => {
        const rows = Array.from({ length: 201 }, (_, index) =>
            probe(
                new Date(
                    Date.UTC(2026, 11, 8, 12, 0, 0) - index * 60_000
                ).toISOString()
            )
        )
        const history = vi.fn(() =>
            Effect.succeed({
                history: rows,
                day: [],
                week: [],
                month: [],
                latest: null,
                config: null,
                lastFailureAt: null,
                lastRecoveryAt: null,
                environments: [],
                environmentLatest: [],
            } satisfies HistoryOutput)
        )

        const snapshot = await Effect.runPromise(
            new ServiceHealthHistoryRepository.live()
                .read(SERVICE_ID)
                .pipe(provideFake(history))
        )

        expect(snapshot.history.truncated).toBe(true)
        expect(snapshot.history.points).toHaveLength(200)
        expect(snapshot.lastProbe).toBeNull()
        expect(snapshot.alerting).toBeNull()
    })

    it('maps a rejected call to StorageFailure instead of a defect', async () => {
        const history = vi.fn(() => Effect.fail(new Error('health down')))

        const exit = await Effect.runPromiseExit(
            new ServiceHealthHistoryRepository.live()
                .read(SERVICE_ID)
                .pipe(provideFake(history))
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
    })

    it('asks health through the internal contract as the BFF', async () => {
        const history = vi.fn(() =>
            Effect.succeed({
                history: [],
                day: [],
                week: [],
                month: [],
                latest: null,
                config: null,
                lastFailureAt: null,
                lastRecoveryAt: null,
                environments: [],
                environmentLatest: [],
            } satisfies HistoryOutput)
        )
        const systemActorEffectFor = vi.fn(
            (_name: string, _contract: unknown, _token: string) => ({ history })
        )

        await Effect.runPromise(
            new ServiceHealthHistoryRepository.live()
                .read(SERVICE_ID)
                .pipe(
                    Effect.provideService(ServiceClients, {
                        systemActorEffectFor,
                    } as unknown as ServiceClients['Service']),
                    Effect.provideService(PlatformSecret, {
                        get: () => Effect.succeed(SECRET),
                        accepted: () => Effect.succeed([]),
                    } as unknown as PlatformSecret['Service'])
                )
        )

        expect(systemActorEffectFor).toHaveBeenCalledWith(
            'health',
            healthInternalContract,
            expect.any(String)
        )
        const token = systemActorEffectFor.mock.calls[0]?.[2] ?? ''
        const claim = verifySystemActorClaim(token, SECRET, 'health')
        expect(claim?.aud).toBe('health')
        expect(claim?.source).toBe('svc-bff')
    })
})
