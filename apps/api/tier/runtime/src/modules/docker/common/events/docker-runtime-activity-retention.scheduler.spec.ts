import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it, vi } from 'vitest'

import type { EffectHostShape } from '@deployer/nest-effect'

import { DockerRuntimeActivities } from '../../repositories/runtime/docker-runtime-activities'

import { startDockerRuntimeActivityRetentionScheduler } from './docker-runtime-activity-retention.scheduler'

describe('docker runtime activity retention scheduler', () => {
    it('reads the configured policy days and prunes with them', async () => {
        const retentionDays = vi.fn(() => Effect.succeed(30))
        const prune = vi.fn(() => Effect.succeed(4))
        let program:
            Effect.Effect<void, never, DockerRuntimeActivities> | undefined

        const host = {
            fork: (
                _label: string,
                effect: Effect.Effect<void, unknown, unknown>
            ) => {
                program = effect as Effect.Effect<
                    void,
                    never,
                    DockerRuntimeActivities
                >
                return () => Promise.resolve()
            },
        } as unknown as EffectHostShape

        const scheduler = startDockerRuntimeActivityRetentionScheduler(host, {
            initialDelayMs: 1,
            tickMs: 60_000,
        })

        await Effect.runPromise(
            Effect.gen(function* () {
                const fiber = yield* Effect.forkChild(program!)
                yield* TestClock.adjust('1 millis')
                yield* Fiber.interrupt(fiber)
            }).pipe(
                Effect.provide(TestClock.layer()),
                Effect.provideService(DockerRuntimeActivities, {
                    retentionDays,
                    prune,
                } as never)
            )
        )

        expect(retentionDays).toHaveBeenCalledOnce()
        expect(prune).toHaveBeenCalledWith(expect.any(Date), 30)
        await scheduler.onModuleDestroy()
    })
})
