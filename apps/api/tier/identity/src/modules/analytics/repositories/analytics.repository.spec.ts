import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { healthInternalContract } from '@deployer/health-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { ServiceClients } from '@deployer/shared/server'

import { AnalyticsRepositoryFailure } from '../analytics.failures'

import { AnalyticsRepository } from './analytics.repository'

/**
 * A fake transport and platform secret, so the repository's health reads run
 * without a peer or a real signing key.
 */
function provideFake(
    analytics: (input: {
        serviceIds: string[]
        since: Date
    }) => Effect.Effect<unknown, unknown>
) {
    const systemActorEffectFor = vi.fn(() => ({ analytics }))
    return {
        systemActorEffectFor,
        run: <A, E>(
            effect: Effect.Effect<A, E, PlatformSecret | ServiceClients>
        ) =>
            effect.pipe(
                Effect.provideService(ServiceClients, {
                    systemActorEffectFor,
                } as never),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as never)
            ),
    }
}

describe('AnalyticsRepository health reads', () => {
    it('maps the latest probe per service and coerces an ISO timestamp', async () => {
        const analytics = vi.fn().mockReturnValue(
            Effect.succeed({
                latest: [
                    {
                        serviceId: 'svc-1',
                        status: 'healthy',
                        message: 'HTTP 200',
                        // Direct HTTP may hand the value back as a string.
                        checkedAt: '2026-12-08T12:00:00.000Z',
                        responseTime: 12,
                    },
                ],
                stats: [],
            })
        )
        const fake = provideFake(analytics)

        const latest = await Effect.runPromise(
            new AnalyticsRepository.live()
                .latestHealthCheckPerService(['svc-1'])
                .pipe(fake.run)
        )

        expect(latest.get('svc-1')).toEqual({
            status: 'healthy',
            message: 'HTTP 200',
            checkedAt: new Date('2026-12-08T12:00:00.000Z'),
            responseTime: 12,
        })
        expect(
            latest.get('svc-1')?.checkedAt instanceof Date
        ).toBe(true)
        expect(fake.systemActorEffectFor).toHaveBeenCalledWith(
            'health',
            healthInternalContract,
            expect.any(String)
        )
        expect(analytics).toHaveBeenCalledWith({
            serviceIds: ['svc-1'],
            since: new Date(0),
        })
    })

    it('folds the status buckets into totals and healthy counts', async () => {
        const since = new Date('2026-12-01T00:00:00.000Z')
        const analytics = vi.fn().mockReturnValue(
            Effect.succeed({
                latest: [],
                stats: [
                    { serviceId: 'svc-1', status: 'healthy', count: 8 },
                    { serviceId: 'svc-1', status: 'unhealthy', count: 2 },
                    { serviceId: 'svc-2', status: 'starting', count: 1 },
                ],
            })
        )
        const fake = provideFake(analytics)

        const stats = await Effect.runPromise(
            new AnalyticsRepository.live()
                .healthCheckStatsSince(['svc-1', 'svc-2'], since)
                .pipe(fake.run)
        )

        expect(analytics).toHaveBeenCalledWith({
            serviceIds: ['svc-1', 'svc-2'],
            since,
        })
        expect(stats.get('svc-1')).toEqual({ total: 10, healthy: 8 })
        expect(stats.get('svc-2')).toEqual({ total: 1, healthy: 0 })
    })

    it('answers empty maps without calling health for an empty input', async () => {
        const analytics = vi.fn()
        const fake = provideFake(analytics)

        const [latest, stats] = await Promise.all([
            Effect.runPromise(
                new AnalyticsRepository.live()
                    .latestHealthCheckPerService([])
                    .pipe(fake.run)
            ),
            Effect.runPromise(
                new AnalyticsRepository.live()
                    .healthCheckStatsSince([], new Date(0))
                    .pipe(fake.run)
            ),
        ])

        expect(latest.size).toBe(0)
        expect(stats.size).toBe(0)
        expect(analytics).not.toHaveBeenCalled()
        expect(fake.systemActorEffectFor).not.toHaveBeenCalled()
    })

    it('maps a failed Effect call to AnalyticsRepositoryFailure instead of a defect', async () => {
        const analytics = vi
            .fn()
            .mockReturnValue(Effect.fail(new Error('health down')))
        const fake = provideFake(analytics)

        const exit = await Effect.runPromiseExit(
            new AnalyticsRepository.live()
                .healthCheckStatsSince(['svc-1'], new Date(0))
                .pipe(fake.run)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(
            AnalyticsRepositoryFailure
        )
    })
})
