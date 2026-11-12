import { Effect, Fiber, Option, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { liveSnapshot } from './live-snapshot.utils'

/** The Effect the helper polls: a rejected Promise stays in the error channel. */
const evaluateWith = <A>(evaluate: () => Promise<A>) =>
    Effect.tryPromise({ try: evaluate, catch: (error) => error })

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

        const emitted = await Effect.runPromise(
            liveSnapshot(evaluateWith(evaluate), { intervalMs: 250 }).pipe(
                Stream.take(3),
                Stream.runCollect
            )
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
            await Effect.runPromise(
                Stream.runHead(
                    liveSnapshot(evaluateWith(evaluate), { intervalMs: 250 })
                )
            )
        )

        expect(value).toBe(42)
        expect(evaluate).toHaveBeenCalledTimes(2)
    })

    it('stops evaluating once the last subscriber goes away', async () => {
        const evaluate = vi.fn(() => Promise.resolve({ at: Date.now() }))

        const reader = Effect.runFork(
            Stream.runDrain(
                liveSnapshot(evaluateWith(evaluate), { intervalMs: 250 })
            )
        )
        await new Promise((resolve) => setTimeout(resolve, 50))
        await Effect.runPromise(Fiber.interrupt(reader))

        const callsAtInterrupt = evaluate.mock.calls.length
        await new Promise((resolve) => setTimeout(resolve, 400))

        expect(evaluate).toHaveBeenCalledTimes(callsAtInterrupt)
    })
})
