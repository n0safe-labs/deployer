import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { healthInternalContract } from '@deployer/health-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { ServiceClients } from '@deployer/shared/server'

import { ServiceCatalogRepository } from './service-catalog.repository'

type LatestOutput = {
    rows: {
        serviceId: string
        status: 'healthy' | 'unhealthy' | 'unknown' | 'starting'
        checkedAt: Date
    }[]
}

function provideFake(
    latest: (input: {
        serviceIds: string[]
    }) => Effect.Effect<unknown, unknown>
) {
    const systemActorEffectFor = vi.fn(() => ({ latest }))
    return {
        systemActorEffectFor,
        run: <A, E>(
            effect: Effect.Effect<A, E, ServiceClients | PlatformSecret>
        ) =>
            effect.pipe(
                Effect.provideService(ServiceClients, {
                    systemActorEffectFor,
                } as unknown as ServiceClients['Service']),
                Effect.provideService(PlatformSecret, {
                    get: () => Effect.succeed('platform-secret'),
                    accepted: () => Effect.succeed([]),
                } as unknown as PlatformSecret['Service'])
            ),
    }
}

describe('ServiceCatalogRepository', () => {
    it('maps the newest probe per service and keeps the newest of duplicates', async () => {
        const older = new Date('2026-12-08T10:00:00.000Z')
        const newer = new Date('2026-12-08T11:00:00.000Z')
        const latest = vi.fn(() =>
            Effect.succeed({
                rows: [
                    {
                        serviceId: 'svc-1',
                        status: 'healthy',
                        checkedAt: newer,
                    },
                    {
                        serviceId: 'svc-1',
                        status: 'unhealthy',
                        checkedAt: older,
                    },
                    {
                        serviceId: 'svc-2',
                        status: 'starting',
                        checkedAt: older,
                    },
                ],
            } satisfies LatestOutput)
        )
        const fake = provideFake(latest)

        const health = await Effect.runPromise(
            new ServiceCatalogRepository.live()
                .healthOf(['svc-1', 'svc-2'])
                .pipe(fake.run)
        )

        expect(latest).toHaveBeenCalledWith({
            serviceIds: ['svc-1', 'svc-2'],
        })
        expect(fake.systemActorEffectFor).toHaveBeenCalledWith(
            'health',
            healthInternalContract,
            expect.any(String)
        )
        expect(health.get('svc-1')).toEqual({
            status: 'healthy',
            checkedAt: newer,
        })
        expect(health.get('svc-2')).toEqual({
            status: 'starting',
            checkedAt: older,
        })
    })

    it('answers an empty map without calling health for an empty input', async () => {
        const latest = vi.fn()
        const fake = provideFake(latest)

        const health = await Effect.runPromise(
            new ServiceCatalogRepository.live().healthOf([]).pipe(fake.run)
        )

        expect(health.size).toBe(0)
        expect(latest).not.toHaveBeenCalled()
        expect(fake.systemActorEffectFor).not.toHaveBeenCalled()
    })

    it('maps a failing call to StorageFailure instead of a defect', async () => {
        const latest = vi.fn(() => Effect.fail(new Error('health down')))
        const fake = provideFake(latest)

        const exit = await Effect.runPromiseExit(
            new ServiceCatalogRepository.live()
                .healthOf(['svc-1'])
                .pipe(fake.run)
        )

        expect(Exit.isFailure(exit)).toBe(true)
        if (!Exit.isFailure(exit)) return
        expect(Cause.squash(exit.cause)).toBeInstanceOf(StorageFailure)
    })
})
