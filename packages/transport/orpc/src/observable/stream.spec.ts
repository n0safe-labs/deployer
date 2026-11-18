import { eventIterator, oc } from '@orpc/contract'
import { Effect, Fiber, Stream } from 'effect'
import { describe, expect, it } from 'vitest'
import * as z from 'zod'

import {
    STREAM_DETAILS_SYMBOL,
    getStreamSchemaDetails,
    streamFromAsyncIterable,
    streamed,
} from './stream'

const chunk = z.object({ id: z.string() })

describe('streamed()', () => {
    it('marks the schema so a link can tell it apart from a plain one', () => {
        const schema = streamed(chunk)
        expect(getStreamSchemaDetails(schema)).toBeDefined()

        const standard = (
            schema as unknown as {
                '~standard': Record<PropertyKey, unknown>
            }
        )['~standard']
        expect(standard[STREAM_DETAILS_SYMBOL]).toBeDefined()
    })

    it('leaves a plain schema unmarked', () => {
        const plain = oc.output(chunk)
        expect(getStreamSchemaDetails(plain)).toBeUndefined()
    })

    it('accepts an AsyncIterable, so a caller may pass the wire form directly', () => {
        const schema = streamed(chunk)
        const iterable = (async function* () {
            await Promise.resolve()
            yield { id: 'a' }
        })()

        const result = schema['~standard'].validate(iterable) as {
            readonly issues?: unknown
        }
        expect(result.issues).toBeUndefined()
    })

    it('still uses the eventIterator transport underneath', () => {
        // A plain eventIterator contract and a streamed() one must be wire-compatible:
        // the difference is what the CALLER holds, not what goes over the socket.
        const streamedSchema = streamed(chunk)
        const iteratorSchema = eventIterator(chunk)
        expect(getStreamSchemaDetails(iteratorSchema)).toBeUndefined()
        expect(getStreamSchemaDetails(streamedSchema)).toBeDefined()
    })
})

describe('streamFromAsyncIterable', () => {
    it('turns an async iterable into a Stream that emits in order', async () => {
        const iterable = (async function* () {
            await Promise.resolve()
            yield 1
            yield 2
            yield 3
        })()

        const collected = await Effect.runPromise(
            Stream.runCollect(
                streamFromAsyncIterable(iterable, (error) => error)
            )
        )
        expect([...collected]).toEqual([1, 2, 3])
    })

    it('converts a thrown transport error into the caller-chosen error type', async () => {
        const iterable = (async function* () {
            await Promise.resolve()
            yield 1
            throw new Error('socket closed')
        })()

        const exit = await Effect.runPromiseExit(
            Stream.runCollect(
                streamFromAsyncIterable(iterable, (error) =>
                    error instanceof Error ? error.message : 'unknown'
                )
            )
        )
        expect(exit._tag).toBe('Failure')
    })

    it('is interruption-aware: a forked consumer stops pulling when interrupted', async () => {
        let produced = 0
        const iterable = (async function* () {
            // Unbounded: only interruption can stop this.
            for (;;) {
                produced += 1
                yield produced
                await new Promise((resolve) => setTimeout(resolve, 1))
            }
        })()

        await Effect.runPromise(
            Effect.scoped(
                Effect.gen(function* () {
                    const fiber = yield* Effect.forkScoped(
                        Stream.runDrain(
                            streamFromAsyncIterable(iterable, (error) => error)
                        )
                    )
                    yield* Effect.sleep('20 millis')
                    yield* Fiber.interrupt(fiber)
                })
            )
        )

        const atInterrupt = produced
        await new Promise((resolve) => setTimeout(resolve, 30))
        // One pull may already be in flight when the interrupt lands; what matters is that the
        // producer STOPS, which the RxJS setInterval version did not guarantee.
        const afterOneTick = produced
        expect(afterOneTick - atInterrupt).toBeLessThanOrEqual(1)

        await new Promise((resolve) => setTimeout(resolve, 30))
        expect(produced).toBe(afterOneTick)
    })
})
