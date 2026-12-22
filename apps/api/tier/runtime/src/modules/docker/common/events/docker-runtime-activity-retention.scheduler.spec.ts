import { Logger } from '@nestjs/common'
import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it, vi } from 'vitest'

import type { EffectHostShape } from '@deployer/nest-effect'

import { DockerRuntimeActivities } from '../../repositories/runtime/docker-runtime-activities'

import { startDockerRuntimeActivityRetentionScheduler } from './docker-runtime-activity-retention.scheduler'

import type { DockerActivityRetentionPolicy } from '../../repositories/runtime/docker-runtime-activities.store'


async function runSchedulerTick(
    policy: DockerActivityRetentionPolicy,
    pruneResult = 0
) {
    const retentionPolicy = vi.fn(() => Effect.succeed(policy))
    const retentionDays = vi.fn(() => Effect.succeed(policy.days ?? 7))
    const prune = vi.fn(() => Effect.succeed(pruneResult))
    let program: Effect.Effect<void, never, DockerRuntimeActivities> | undefined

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
            const fiber = yield* Effect.forkChild(program)
            yield* TestClock.adjust('1 millis')
            yield* Fiber.interrupt(fiber)
        }).pipe(
            Effect.provide(TestClock.layer()),
            Effect.provideService(DockerRuntimeActivities, {
                retentionPolicy,
                retentionDays,
                prune,
            } as never)
        )
    )

    await scheduler.onModuleDestroy()
    return { retentionPolicy, retentionDays, prune }
}

describe('docker runtime activity retention scheduler', () => {
    it('reads the configured policy days and prunes with them', async () => {
        const { retentionPolicy, retentionDays, prune } =
            await runSchedulerTick(
                {
                    enabled: true,
                    usable: true,
                    days: 30,
                    configurationError: null,
                    source: 'policy',
                },
                4
            )

        expect(retentionPolicy).toHaveBeenCalledOnce()
        expect(retentionDays).not.toHaveBeenCalled()
        expect(prune).toHaveBeenCalledOnce()
        expect(prune).toHaveBeenCalledWith(expect.any(Date), 30)
    })

    it('skips pruning when the unified policy is disabled', async () => {
        const { prune } = await runSchedulerTick({
            enabled: false,
            usable: true,
            days: null,
            configurationError: null,
            source: 'policy',
        })

        expect(prune).not.toHaveBeenCalled()
    })

    it('logs a warning and skips pruning when the policy is unusable', async () => {
        const warn = vi
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined)
        try {
            const { prune } = await runSchedulerTick({
                enabled: true,
                usable: false,
                days: null,
                configurationError:
                    'retention_policies.docker_activity: retention_days must be a whole number in [1, 3650].',
                source: 'policy',
            })

            expect(prune).not.toHaveBeenCalled()
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining(
                    'retention_policies.docker_activity: retention_days'
                )
            )
        } finally {
            warn.mockRestore()
        }
    })

    it('prunes with legacy fallback days when resolved from docker_event_log_policies', async () => {
        const { prune } = await runSchedulerTick({
            enabled: true,
            usable: true,
            days: 14,
            configurationError: null,
            source: 'docker_event_log_policy',
        })

        expect(prune).toHaveBeenCalledWith(expect.any(Date), 14)
    })
})
