import { Deferred, Effect, Fiber } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { SupervisorOrchestratorShape } from '@deployer/supervision'

import { SupervisorEventBus } from './supervisor-event.bus'
import {
    makeSupervisorRegistrar,
    type SupervisorRegistration,
} from './supervisor-registration'
import { makeSupervisorDriftControl } from './supervisors.module'

const registration = (
    id: string,
    activate: SupervisorRegistration['activate'],
    blocking?: boolean
): SupervisorRegistration => ({
    supervisor: { id } as never,
    activate,
    blocking,
})

describe('makeSupervisorRegistrar', () => {
    const orchestrator = () =>
        ({
            register: vi.fn(() => Effect.void),
        }) as unknown as SupervisorOrchestratorShape & {
            register: ReturnType<typeof vi.fn>
        }

    it('registers what activates, skips a null activation and logs (never fails) one that errors', async () => {
        const o = orchestrator()
        const registrar = makeSupervisorRegistrar(
            [
                registration('ok', Effect.succeed({})),
                registration('skipped', Effect.succeed(null)),
                registration('broken', Effect.fail(new Error('provider down'))),
            ],
            o
        )
        await Effect.runPromise(registrar.onModuleInit())
        expect(o.register).toHaveBeenCalledTimes(1)
        expect((o.register.mock.calls[0]?.[0] as { id: string }).id).toBe('ok')
    })

    it('does not wait for a non-blocking registration, and interrupts the background loops on stop', async () => {
        const o = orchestrator()
        let interrupted = false
        const started = Effect.runSync(Deferred.make<undefined>())
        const loop = Effect.gen(function* () {
            yield* Deferred.succeed(started, undefined)
            yield* Effect.never
        }).pipe(
            Effect.onInterrupt(() =>
                Effect.sync(() => {
                    interrupted = true
                })
            )
        )
        const registrar = makeSupervisorRegistrar(
            [
                registration('loop', Effect.succeed({ background: loop })),
                registration('slow', Effect.never, false),
            ],
            o
        )
        await Effect.runPromise(registrar.onModuleInit())
        expect(o.register).toHaveBeenCalledTimes(1)
        // The loop signals its own start, so the interrupt below is observable
        // without a timer.
        await Effect.runPromise(Deferred.await(started))
        await Effect.runPromise(registrar.onModuleDestroy())
        expect(interrupted).toBe(true)
    })
})

describe('makeSupervisorDriftControl', () => {
    it('starts drift control on ready only when something is registered, and stops it on stop', async () => {
        const stop = vi.fn(() => Effect.void)
        const start = Effect.succeed({ stop: Effect.suspend(stop) })
        const withSupervisors = {
            list: () => [{}],
            startDriftControl: start,
        } as unknown as SupervisorOrchestratorShape
        const empty = {
            list: () => [],
            startDriftControl: start,
        } as unknown as SupervisorOrchestratorShape
        const previous = process.env.NODE_ENV
        process.env.NODE_ENV = 'production'
        try {
            const control = makeSupervisorDriftControl(withSupervisors)
            await Effect.runPromise(control.onApplicationBootstrap!())
            await Effect.runPromise(control.onModuleDestroy!())
            expect(stop).toHaveBeenCalledOnce()

            stop.mockClear()
            const idle = makeSupervisorDriftControl(empty)
            await Effect.runPromise(idle.onApplicationBootstrap!())
            await Effect.runPromise(idle.onModuleDestroy!())
            expect(stop).not.toHaveBeenCalled()
        } finally {
            process.env.NODE_ENV = previous
        }
    })
})

describe('SupervisorEventBus facade', () => {
    it('lets the Effect bus see what the facade emits', async () => {
        const bus = new SupervisorEventBus.live()
        const seen = await Effect.runPromise(
            Effect.gen(function* () {
                // Start the read first: the bus delivers a live event only to a
                // subscriber that is already attached.
                const fiber = yield* bus.core.once({}).pipe(Effect.forkScoped)
                yield* Effect.yieldNow
                bus.emit({
                    type: 'state-changed',
                    supervisorId: 'x',
                    at: new Date().toISOString(),
                })
                return yield* Fiber.join(fiber)
            }).pipe(Effect.scoped)
        )
        expect(seen).toMatchObject({ supervisorId: 'x' })
    })
})
