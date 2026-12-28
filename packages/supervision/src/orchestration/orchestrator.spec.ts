import { Cause, Effect, Exit, Fiber, Logger } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    SupervisorEventBus,
    type SupervisorEventBusShape,
} from '../events/event-bus'
import { baseSupervisorPayloadSchema } from '../schemas/probe'
import { baseSupervisorProcessInfoSchema } from '../schemas/process-info'
import { makeSupervisor, type AnySupervisor } from '../supervisor/supervisor'

import { everyInterval } from './drift-control'
import { SupervisorOrchestrator } from './orchestrator'

async function run<A, E>(effect: Effect.Effect<A, E>): Promise<A> {
    const exit = await Effect.runPromiseExit(effect)
    if (Exit.isSuccess(exit)) return exit.value
    throw Cause.squash(exit.cause)
}

const payload = () => ({ checkedAt: new Date().toISOString(), latencyMs: 1 })

function captureLogs() {
    const logs: { readonly level: string; readonly message: string }[] = []
    const logger = Logger.make<unknown, undefined>(({ logLevel, message }) => {
        const parts = Array.isArray(message) ? message : [message]
        logs.push({
            level: String(logLevel).toUpperCase(),
            message: parts.map(String).join(' '),
        })
    })
    return { logs, layer: Logger.layer([logger]) }
}

function supervisor(
    id: string,
    converge: Effect.Effect<void, unknown> = Effect.void,
    source: unknown = null,
    bus?: SupervisorEventBusShape
): AnySupervisor {
    return makeSupervisor(
        {
            id,
            description: id,
            payloadSchema: baseSupervisorPayloadSchema,
            processInfoSchema: baseSupervisorProcessInfoSchema,
            converge,
            probe: Effect.succeed({ healthy: true, payload: payload() }),
            degradedPayload: () => payload(),
            processInfo: Effect.succeed({}),
        },
        { source, label: id, ...(bus ? { bus } : {}) }
    )
}

describe('SupervisorOrchestrator', () => {
    it('registers once and rejects another supervisor with the same id', async () => {
        const orchestrator = new SupervisorOrchestrator.live()
        const first = supervisor('a', Effect.void, { n: 1 })
        await run(orchestrator.register(first))
        await run(orchestrator.register(first))

        await expect(
            run(orchestrator.register(supervisor('a', Effect.void, { n: 2 })))
        ).rejects.toThrow(/Duplicate supervisorId "a"/)
        expect(orchestrator.list()).toHaveLength(1)
    })

    it('converges everything in parallel, isolating a failure', async () => {
        const orchestrator = new SupervisorOrchestrator.live()
        await run(orchestrator.register(supervisor('ok')))
        await run(
            orchestrator.register(
                supervisor('bad', Effect.fail(new Error('boom')))
            )
        )

        const states = await run(orchestrator.ensureAll)

        expect(states.get('ok')).toBe('converged')
        expect(states.get('bad')).toBe('degraded')
        expect((await run(orchestrator.degraded)).map((s) => s.id)).toEqual([
            'bad',
        ])
    })

    it('converges one supervisor on demand, and answers null for an unknown id', async () => {
        const orchestrator = new SupervisorOrchestrator.live()
        await run(orchestrator.register(supervisor('a')))

        expect(await run(orchestrator.convergeNow('a'))).toBe('converged')
        expect(await run(orchestrator.convergeNow('missing'))).toBeNull()
    })

    it('waits for a supervisor that registers late, and gives up after the timeout', async () => {
        const orchestrator = new SupervisorOrchestrator.live()

        const waiting = run(orchestrator.getById('late', { timeoutMs: 2_000 }))
        setTimeout(
            () => void run(orchestrator.register(supervisor('late'))),
            100
        )

        expect((await waiting)?.id).toBe('late')
        expect(
            await run(orchestrator.getById('never', { timeoutMs: 120 }))
        ).toBeNull()
    })

    it('finds a supervisor by the object it was built from', async () => {
        class Marker {}
        const orchestrator = new SupervisorOrchestrator.live()
        await run(
            orchestrator.register(supervisor('m', Effect.void, new Marker()))
        )

        const found = await run(
            orchestrator.getMatching((s) => s.source instanceof Marker)
        )

        expect(found?.id).toBe('m')
    })

    it('probes every supervisor and publishes each snapshot', async () => {
        const bus = await run(SupervisorEventBus.live)
        const emit = vi.spyOn(bus, 'emit')
        const orchestrator = new SupervisorOrchestrator.live(bus)
        await run(
            orchestrator.register(supervisor('a', Effect.void, null, bus))
        )

        const healths = await run(orchestrator.healthOfAll)

        expect(healths.map((h) => h.supervisorId)).toEqual(['a'])
        expect(emit).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'health-snapshot',
                supervisorId: 'a',
            })
        )
    })

    it('retries a degraded supervisor until it recovers, and stops with the handle', async () => {
        let attempts = 0
        const flaky = Effect.suspend(() =>
            ++attempts < 3
                ? Effect.fail(new Error('db not ready'))
                : Effect.void
        )
        const orchestrator = new SupervisorOrchestrator.live(undefined, {
            degradedRetryMs: 20,
            reconcileSweepMs: 60_000,
        })
        await run(orchestrator.register(supervisor('flaky', flaky)))

        const control = await run(orchestrator.startDriftControl)
        await new Promise((resolve) => setTimeout(resolve, 250))
        await run(control.stop)

        expect(attempts).toBe(3)
        expect(await run(orchestrator.degraded)).toEqual([])
    })

    it('corrects drift: a converged supervisor is converged again by the sweep', async () => {
        let passes = 0
        const counting = Effect.sync(() => void (passes += 1))
        const orchestrator = new SupervisorOrchestrator.live(undefined, {
            degradedRetryMs: 60_000,
            reconcileSweepMs: 20,
        })
        await run(orchestrator.register(supervisor('steady', counting)))

        const control = await run(orchestrator.startDriftControl)
        await new Promise((resolve) => setTimeout(resolve, 200))
        await run(control.stop)

        expect(passes).toBeGreaterThan(2)
    })

    it('logs only a health transition summary, staying quiet when health is unchanged', async () => {
        let healthy = true
        const orchestrator = new SupervisorOrchestrator.live()
        const mutable = makeSupervisor({
            id: 'mutable',
            description: 'mutable',
            payloadSchema: baseSupervisorPayloadSchema,
            processInfoSchema: baseSupervisorProcessInfoSchema,
            converge: Effect.void,
            probe: Effect.suspend(() =>
                Effect.succeed({ healthy, payload: payload() })
            ),
            degradedPayload: () => payload(),
            processInfo: Effect.succeed({}),
        })
        await run(orchestrator.register(mutable))
        await run(orchestrator.ensureAll)
        const { logs, layer } = captureLogs()
        const withLogs = <A>(effect: Effect.Effect<A, unknown>) =>
            run(effect.pipe(Effect.provide(layer)))

        await withLogs(orchestrator.healthOfAll)
        await withLogs(orchestrator.healthOfAll)
        expect(
            logs.filter((entry) => entry.message.includes('Health transition'))
        ).toHaveLength(1)

        healthy = false
        await withLogs(orchestrator.healthOfAll)
        const transitions = logs.filter((entry) =>
            entry.message.includes('Health transition')
        )
        expect(transitions).toHaveLength(2)
        expect(transitions[1]).toMatchObject({ level: 'WARN' })
        expect(transitions[1]?.message).toContain('mutable')
    })

    it('logs degraded boot, recovery on retry, and stays quiet on steady retries', async () => {
        let attempts = 0
        const flaky = supervisor(
            'flaky',
            Effect.suspend(() => {
                attempts += 1
                return attempts < 2
                    ? Effect.fail(new Error('db not ready'))
                    : Effect.void
            })
        )
        const orchestrator = new SupervisorOrchestrator.live(undefined, {
            degradedRetryMs: 20,
            reconcileSweepMs: 60_000,
        })
        await run(orchestrator.register(flaky))
        const { logs, layer } = captureLogs()
        const control = await run(
            orchestrator.startDriftControl.pipe(Effect.provide(layer))
        )
        await vi.waitFor(() =>
            expect(
                logs.some((entry) =>
                    entry.message.includes('recovered on retry')
                )
            ).toBe(true)
        )
        await new Promise((resolve) => setTimeout(resolve, 80))
        await run(control.stop)

        const flakyLogs = logs.filter((entry) =>
            entry.message.includes('flaky')
        )
        expect(
            flakyLogs.some(
                (entry) =>
                    entry.level === 'WARN' &&
                    entry.message.includes('DEGRADED')
            )
        ).toBe(true)
        expect(
            flakyLogs.some(
                (entry) =>
                    entry.level === 'INFO' &&
                    entry.message.includes('recovered on retry')
            )
        ).toBe(true)
        expect(
            flakyLogs.filter(
                (entry) =>
                    entry.message.includes('DEGRADED') ||
                    entry.message.includes('recovered on retry')
            )
        ).toHaveLength(2)
    })

    it('keeps steady reconcile sweeps quiet', async () => {
        let passes = 0
        const steady = supervisor(
            'steady',
            Effect.sync(() => {
                passes += 1
            })
        )
        const orchestrator = new SupervisorOrchestrator.live(undefined, {
            degradedRetryMs: 60_000,
            reconcileSweepMs: 20,
        })
        await run(orchestrator.register(steady))
        const { logs, layer } = captureLogs()
        const control = await run(
            orchestrator.startDriftControl.pipe(Effect.provide(layer))
        )
        await vi.waitFor(() => expect(passes).toBeGreaterThan(2))
        await run(control.stop)

        const steadyLogs = logs.filter((entry) =>
            entry.message.includes('steady')
        )
        expect(steadyLogs).toHaveLength(1)
        expect(steadyLogs[0]?.message).toContain('converged')
    })

    it('logs pending on change and recovery on the sweep that clears it', async () => {
        let blocked = false
        const changing = makeSupervisor({
            id: 'changing',
            description: 'changing',
            payloadSchema: baseSupervisorPayloadSchema,
            processInfoSchema: baseSupervisorProcessInfoSchema,
            converge: Effect.void,
            probe: Effect.succeed({ healthy: true, payload: payload() }),
            degradedPayload: () => payload(),
            processInfo: Effect.succeed({}),
            blocker: Effect.suspend(() =>
                Effect.succeed(blocked ? 'waiting for db' : null)
            ),
        })
        const orchestrator = new SupervisorOrchestrator.live(undefined, {
            degradedRetryMs: 60_000,
            reconcileSweepMs: 20,
        })
        await run(orchestrator.register(changing))
        const { logs, layer } = captureLogs()
        const control = await run(
            orchestrator.startDriftControl.pipe(Effect.provide(layer))
        )
        await vi.waitFor(() =>
            expect(
                logs.some((entry) => entry.message.includes('changing'))
            ).toBe(true)
        )

        blocked = true
        await vi.waitFor(() =>
            expect(
                logs.some((entry) =>
                    entry.message.includes('deferred (pending)')
                )
            ).toBe(true)
        )
        blocked = false
        await vi.waitFor(() =>
            expect(
                logs.some((entry) =>
                    entry.message.includes('recovered (converged)')
                )
            ).toBe(true)
        )
        await run(control.stop)

        const pending = logs.find((entry) =>
            entry.message.includes('deferred (pending)')
        )
        expect(pending).toMatchObject({ level: 'INFO' })
    })

    it('dedupes repeated identical everyInterval failures', async () => {
        const { logs, layer } = captureLogs()
        let runs = 0
        const failing = everyInterval(
            'pass',
            5,
            Effect.suspend(() => {
                runs += 1
                return Effect.fail(new Error('same failure'))
            })
        )
        const fiber = Effect.runFork(failing.pipe(Effect.provide(layer)))
        await vi.waitFor(() => expect(runs).toBeGreaterThan(2))
        await Effect.runPromise(Fiber.interrupt(fiber))

        expect(
            logs.filter((entry) => entry.message.includes('pass failed'))
        ).toHaveLength(1)
    })
})
