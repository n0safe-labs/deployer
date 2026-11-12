import { describe, expect, it } from 'vitest'
import { Effect, Stream } from 'effect'
import * as z from 'zod'

import { contractBuilder } from '@deployer/events'

import { BaseEventService } from './base/index'

const testContracts = {
    changed: contractBuilder()
        .input(z.object({ id: z.string() }))
        .output(z.object({ value: z.string() }))
        .build(),
} as const

class TestEventService extends BaseEventService<typeof testContracts> {
    constructor() {
        super('test', testContracts)
    }
}

describe('BaseEventService (RxJS internals)', () => {
    it('should emit to async iterable subscription', async () => {
        const service = new TestEventService()
        const subscription = service.subscribe('changed', { id: 'abc' })

        const pending = subscription.next()
        service.emit('changed', { id: 'abc' }, { value: 'hello' })

        await expect(pending).resolves.toEqual({
            value: { value: 'hello' },
            done: false,
        })
        await subscription.return?.()
    })

    it('should track subscriber count and cleanup on return', async () => {
        const service = new TestEventService()

        const subscription = service.subscribe('changed', { id: 'abc' })
        expect(service.getSubscriberCount('changed', { id: 'abc' })).toBe(1)
        expect(service.hasSubscribers('changed', { id: 'abc' })).toBe(true)

        await subscription.return?.()

        expect(service.getSubscriberCount('changed', { id: 'abc' })).toBe(0)
        expect(service.hasSubscribers('changed', { id: 'abc' })).toBe(false)
    })

    it('should complete subscription when removeAllSubscribers is called', async () => {
        const service = new TestEventService()

        const subscription = service.subscribe('changed', { id: 'abc' })
        const pending = subscription.next()

        service.removeAllSubscribers('changed', { id: 'abc' })

        await expect(pending).resolves.toEqual({ value: undefined, done: true })
    })

    it('should clear all active events', async () => {
        const service = new TestEventService()

        const subA = service.subscribe('changed', { id: 'a' })
        const subB = service.subscribe('changed', { id: 'b' })

        expect(service.getActiveEvents()).toHaveLength(2)

        service.clearAll()

        expect(service.getActiveEvents()).toHaveLength(0)

        await subA.return?.()
        await subB.return?.()
    })

    it('should replay and filter events using queryByInput$ fuzzy search', async () => {
        const service = new TestEventService()

        service.emit('changed', { id: 'abc' }, { value: 'first' })
        service.emit('changed', { id: 'def' }, { value: 'second' })

        const received: { input: { id: string }; output: { value: string } }[] =
            []

        // `queryByInput$` returns a Stream: consume it on a fiber and join once it has what the test
        // asserts, instead of keeping an RxJS subscription alive on a timer.
        await Effect.runPromise(
            service
                .queryByInput$('changed', {
                    includePersisted: false,
                    fuzzy: 'abc',
                    replayLimit: 20,
                })
                .pipe(
                    Stream.take(1),
                    Stream.runForEach((event) =>
                        Effect.sync(() => {
                            received.push(event)
                        })
                    )
                )
        )

        expect(received).toEqual([
            {
                input: { id: 'abc' },
                output: { value: 'first' },
            },
        ])
    })
})
