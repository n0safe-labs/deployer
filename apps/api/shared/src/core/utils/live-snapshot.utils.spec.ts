import { Deferred, Effect, Fiber, Option, Stream } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it, vi } from 'vitest'

import { liveSnapshot } from './live-snapshot.utils'

/** The Effect the helper polls: a rejected Promise stays in the error channel. */
const evaluateWith = <A>(evaluate: () => Promise<A>) =>
    Effect.tryPromise({ try: evaluate, catch: (error) => error })

/** Run a stream test on `TestClock`, so the polling interval is a value the test controls. */
const withClock = <A, E>(effect: Effect.Effect<A, E>): Promise<A> =>
    Effect.runPromise(effect.pipe(Effect.provide(TestClock.layer())))

/**
 * `liveSnapshot` is the whole "poll on the server, push on change" contract the
 * `…/stream` analytics and cluster endpoints sit on. Three behaviours matter, and
 * each was a bug in the client-side polling it replaces:
 */
describe('liveSnapshot', () => {
    it('emits the first snapshot immediately, then only CHANGED ones', async () => {
        const snapshots = [1, 1, 2, 2, 3]
        let index = 0
        const evaluate = vi.fn(() => Promise.resolve(snapshots[index++] ?? 3))

        const emitted = await withClock(
            Effect.gen(function* () {
                const fiber = yield* Effect.forkChild(
                    liveSnapshot(evaluateWith(evaluate), {
                        intervalMs: 250,
                    }).pipe(Stream.take(3), Stream.runCollect)
                )
                yield* TestClock.adjust('1 second')
                return yield* Fiber.join(fiber)
            })
        )

        // 1 → 2 → 3; the duplicate 1 and 2 are suppressed.
        expect([...emitted]).toEqual([1, 2, 3])
    })

    it('drops a failed evaluation and keeps the stream alive', async () => {
        const evaluate = vi
            .fn<() => Promise<number>>()
            .mockRejectedValueOnce(new Error('transient'))
            .mockResolvedValue(42)

        const value = Option.getOrThrow(
            await withClock(
                Effect.gen(function* () {
                    const fiber = yield* Effect.forkChild(
                        Stream.runHead(
                            liveSnapshot(evaluateWith(evaluate), {
                                intervalMs: 250,
                            })
                        )
                    )
                    yield* TestClock.adjust('250 millis')
                    return yield* Fiber.join(fiber)
                })
            )
        )

        expect(value).toBe(42)
        expect(evaluate).toHaveBeenCalledTimes(2)
    })

    it('stops evaluating once the last subscriber goes away', async () => {
        const firstEvaluation = Effect.runSync(Deferred.make<undefined>())
        const evaluate = vi.fn(() =>
            Promise.resolve({ at: Date.now() })
        )
        const evaluating = Effect.tryPromise({
            try: evaluate,
            catch: (error) => error,
        }).pipe(
            Effect.tap(() =>
                Deferred.succeed(firstEvaluation, undefined)
            )
        )

        const callsAtInterrupt = await withClock(
            Effect.gen(function* () {
                const reader = yield* Effect.forkChild(
                    Stream.runDrain(
                        liveSnapshot(evaluating, { intervalMs: 250 })
                    )
                )
                yield* Deferred.await(firstEvaluation)
                yield* Fiber.interrupt(reader)
                const calls = evaluate.mock.calls.length
                // Ten seconds of clock: none of it may produce another evaluation.
                yield* TestClock.adjust('10 seconds')
                return calls
            })
        )

        expect(callsAtInterrupt).toBe(1)
        expect(evaluate).toHaveBeenCalledTimes(callsAtInterrupt)
    })
})
