import { describe, expect, it, vi } from 'vitest'
import { Effect, Schedule, Stream } from 'effect'

import { streamToObservable } from './stream-to-observable'

/** Collect what an Observable emits until it completes or the test stops it. */
function collect<T>(source: {
    subscribe: (o: {
        next: (v: T) => void
        error: (e: unknown) => void
        complete: () => void
    }) => { unsubscribe: () => void }
}): { values: T[]; errors: unknown[] } {
    const values: T[] = []
    const errors: unknown[] = []
    source.subscribe({
        next: (v) => values.push(v),
        error: (e) => errors.push(e),
        complete: () => undefined,
    })
    return { values, errors }
}

describe('streamToObservable', () => {
    it('emits every element in order', async () => {
        const { values } = collect(streamToObservable(Stream.make(1, 2, 3)))
        await new Promise((r) => setTimeout(r, 20))
        expect(values).toEqual([1, 2, 3])
    })

    it('reports a stream failure through onError AND subscriber.error', async () => {
        const onError = vi.fn()
        const { errors } = collect(
            streamToObservable(
                Stream.make(1).pipe(
                    Stream.concat(Stream.fail(new Error('engine gone')))
                ),
                { onError }
            )
        )

        await new Promise((r) => setTimeout(r, 30))

        expect(onError).toHaveBeenCalledTimes(1)
        expect(errors).toHaveLength(1)
    })

    it('STOPS the producer when the subscription is torn down', async () => {
        // The property the previous `setInterval` shape could not guarantee: unsubscribing interrupts
        // the fiber that owns the schedule, so nothing keeps polling.
        let ticks = 0
        const ticks$ = streamToObservable(
            Stream.fromEffectSchedule(
                Effect.sync(() => {
                    ticks += 1
                    return ticks
                }),
                Schedule.spaced('5 millis')
            )
        )

        const subscription = ticks$.subscribe({
            next: () => undefined,
            error: () => undefined,
            complete: () => undefined,
        })

        await new Promise((r) => setTimeout(r, 40))
        const atTeardown = ticks
        subscription.unsubscribe()

        // One tick may already be in flight; what matters is that it does not keep going.
        await new Promise((r) => setTimeout(r, 40))
        expect(ticks - atTeardown).toBeLessThanOrEqual(1)
        expect(atTeardown).toBeGreaterThan(0)
    })
})
