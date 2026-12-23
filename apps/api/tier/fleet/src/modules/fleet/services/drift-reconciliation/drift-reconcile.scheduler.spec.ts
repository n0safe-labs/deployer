import { Effect, Fiber } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { EffectHostShape } from '@deployer/nest-effect'
import { ControlPlaneLeaderService } from '@deployer/shared/core/modules/database/services/control-plane-leader.service'

import { DriftReconciliationBoundsError } from './drift-reconciliation.errors'
import {
    DRIFT_RECONCILE_SWEEP_LEASE,
    DriftReconcileScheduler,
    driftReconcileSweep,
} from './drift-reconcile.scheduler'
import { DriftReconcileService } from './drift-reconcile.service'

function fakeHost() {
    const forks: { label: string; effect: unknown }[] = []
    const stop = vi.fn(() => Promise.resolve())
    const host = {
        fork: vi.fn((label: string, effect: unknown) => {
            forks.push({ label, effect })
            return stop
        }),
    } as unknown as EffectHostShape
    return { host, forks, stop }
}

async function runUntil(
    effect: unknown,
    done: () => boolean,
    ceilingMs = 5_000
): Promise<void> {
    const fiber = Effect.runFork(effect as Effect.Effect<void>)
    const deadline = Date.now() + ceilingMs
    while (!done() && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 5))
    }
    await Effect.runPromise(Fiber.interrupt(fiber))
}

async function runSweep(acquires: boolean): Promise<{
    readonly runScheduledSweep: ReturnType<typeof vi.fn>
    readonly tryAcquire: ReturnType<typeof vi.fn>
}> {
    const runScheduledSweep = vi.fn(() =>
        Effect.succeed({
            scannedScopes: 1,
            clean: 1,
            drifted: 0,
            reconciled: 0,
            partial: 0,
            refused: 0,
            ignored: 0,
        })
    )
    const tryAcquire = vi.fn(() => Effect.succeed(acquires))
    await Effect.runPromise(
        driftReconcileSweep().pipe(
            Effect.provideService(DriftReconcileService, {
                runScheduledSweep,
            } as never),
            Effect.provideService(ControlPlaneLeaderService, {
                isLeader: vi.fn(() => acquires),
                tryAcquire,
                release: () => Effect.void,
            } as never)
        ) as Effect.Effect<void, unknown>
    )
    return { runScheduledSweep, tryAcquire }
}

describe('driftReconcileSweep lease gating', () => {
    it('sweeps only after the named reconciliation lease is acquired or refreshed', async () => {
        const { runScheduledSweep, tryAcquire } = await runSweep(true)
        expect(tryAcquire).toHaveBeenCalledWith(DRIFT_RECONCILE_SWEEP_LEASE)
        expect(runScheduledSweep).toHaveBeenCalledTimes(1)
    })

    it('stays quiet on a follower whose peer holds the lease', async () => {
        const { runScheduledSweep, tryAcquire } = await runSweep(false)
        expect(tryAcquire).toHaveBeenCalledWith(DRIFT_RECONCILE_SWEEP_LEASE)
        expect(runScheduledSweep).not.toHaveBeenCalled()
    })
})

describe('DriftReconcileScheduler', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('forks exactly one loop, even when start is called again', () => {
        const { host, forks } = fakeHost()
        const scheduler = new DriftReconcileScheduler.live(
            host,
            1_000,
            10_000,
            () => Effect.void
        )
        scheduler.start()
        scheduler.start()
        expect(forks.map((fork) => fork.label)).toEqual([
            'fleet/drift-reconcile-scheduler',
        ])
    })

    it('stops the loop once on shutdown', async () => {
        const { host, stop } = fakeHost()
        const scheduler = new DriftReconcileScheduler.live(
            host,
            1_000,
            10_000,
            () => Effect.void
        )
        await scheduler.onApplicationShutdown()
        expect(stop).toHaveBeenCalledTimes(1)
    })

    it('runs a sweep on every tick, not before the startup delay', async () => {
        const { host, forks } = fakeHost()
        let calls = 0
        new DriftReconcileScheduler.live(host, 5, 0, () =>
            Effect.sync(() => {
                calls += 1
            })
        )
        await runUntil(forks[0]?.effect, () => calls > 1)
        expect(calls).toBeGreaterThan(1)
    })

    it('survives a failed sweep and keeps the cadence', async () => {
        const { host, forks } = fakeHost()
        let calls = 0
        new DriftReconcileScheduler.live(host, 5, 0, () => {
            calls += 1
            return calls === 1
                ? Effect.fail(new Error('storage said no'))
                : Effect.void
        })
        await runUntil(forks[0]?.effect, () => calls > 1)
        expect(calls).toBeGreaterThan(1)
    })

    it('rejects invalid interval and startup delay bounds with a typed error and never forks', () => {
        const maxMs = 24 * 60 * 60 * 1000
        const cases: [number, number, string, string][] = [
            [0, 0, 'drift_scheduler_interval_out_of_bounds', 'intervalMs'],
            [-5, 0, 'drift_scheduler_interval_out_of_bounds', 'intervalMs'],
            [
                Number.NaN,
                0,
                'drift_scheduler_interval_out_of_bounds',
                'intervalMs',
            ],
            [
                Number.POSITIVE_INFINITY,
                0,
                'drift_scheduler_interval_out_of_bounds',
                'intervalMs',
            ],
            [1.5, 0, 'drift_scheduler_interval_out_of_bounds', 'intervalMs'],
            [
                maxMs + 1,
                0,
                'drift_scheduler_interval_out_of_bounds',
                'intervalMs',
            ],
            [
                5,
                -1,
                'drift_scheduler_initial_delay_out_of_bounds',
                'initialDelayMs',
            ],
            [
                5,
                Number.NaN,
                'drift_scheduler_initial_delay_out_of_bounds',
                'initialDelayMs',
            ],
            [
                5,
                Number.POSITIVE_INFINITY,
                'drift_scheduler_initial_delay_out_of_bounds',
                'initialDelayMs',
            ],
            [
                5,
                1.5,
                'drift_scheduler_initial_delay_out_of_bounds',
                'initialDelayMs',
            ],
            [
                5,
                maxMs + 1,
                'drift_scheduler_initial_delay_out_of_bounds',
                'initialDelayMs',
            ],
        ]
        for (const [intervalMs, initialDelayMs, code, field] of cases) {
            const { host, forks } = fakeHost()
            let caught: unknown = null
            try {
                new DriftReconcileScheduler.live(
                    host,
                    intervalMs,
                    initialDelayMs,
                    () => Effect.void
                )
            } catch (error) {
                caught = error
            }
            expect(caught).toBeInstanceOf(DriftReconciliationBoundsError)
            expect(caught).toMatchObject({
                code,
                field,
                reason: expect.any(String),
            })
            expect(forks).toHaveLength(0)
        }
    })

    it('accepts the boundary scheduler bounds including 5ms cadence and zero delay', () => {
        const maxMs = 24 * 60 * 60 * 1000
        for (const [intervalMs, initialDelayMs] of [
            [1, 0],
            [5, 0],
            [maxMs, maxMs],
        ] as const) {
            const { host, forks } = fakeHost()
            expect(
                () =>
                    new DriftReconcileScheduler.live(
                        host,
                        intervalMs,
                        initialDelayMs,
                        () => Effect.void
                    )
            ).not.toThrow()
            expect(forks).toHaveLength(1)
        }
    })
})
