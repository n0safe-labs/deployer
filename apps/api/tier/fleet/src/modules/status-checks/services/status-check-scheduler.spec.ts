import { Effect, Fiber } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { EffectHostShape } from '@deployer/nest-effect'

import { StatusCheckScheduler } from './status-check-scheduler'

/** A host that records the program instead of running it. */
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

describe('StatusCheckScheduler', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('forks exactly one loop, even when start is called again', () => {
        const { host, forks } = fakeHost()
        const scheduler = new StatusCheckScheduler.live(
            host,
            1_000,
            10_000,
            () => Effect.void
        )
        scheduler.start()
        scheduler.start()
        expect(forks.map((fork) => fork.label)).toEqual([
            'fleet/status-check-scheduler',
        ])
    })

    it('stops the loop once on shutdown', async () => {
        const { host, stop } = fakeHost()
        const scheduler = new StatusCheckScheduler.live(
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
        new StatusCheckScheduler.live(host, 5, 0, () =>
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
        new StatusCheckScheduler.live(host, 5, 0, () => {
            calls += 1
            return calls === 1
                ? Effect.fail(new Error('database said no'))
                : Effect.void
        })
        await runUntil(forks[0]?.effect, () => calls > 1)
        expect(calls).toBeGreaterThan(1)
    })
})
