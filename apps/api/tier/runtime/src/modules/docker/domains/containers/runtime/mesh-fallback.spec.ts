import { Effect, Fiber, Stream } from 'effect'
import { TestClock } from 'effect/testing'
import { describe, expect, it, vi } from 'vitest'

import {
    firstResponse,
    isContainerNotFoundLikeError,
    isTerminalSessionNotFoundError,
    streamMeshLogs,
    streamMeshTerminalEvents,
    withMeshFallback,
} from './mesh-fallback'

const entry = (message: string) =>
    ({
        id: message,
        timestamp: '2026-10-01T10:00:00.000Z',
        stream: 'stdout',
        level: 'info',
        message,
    }) as never

describe('mesh fallback', () => {
    it('recognises a missing container or terminal session from the error text', () => {
        expect(
            isContainerNotFoundLikeError(new Error('No such container: abc'))
        ).toBe(true)
        expect(
            isContainerNotFoundLikeError(new Error('container abc not found'))
        ).toBe(true)
        expect(
            isContainerNotFoundLikeError(new Error('404 container gone'))
        ).toBe(true)
        expect(
            isContainerNotFoundLikeError(new Error('permission denied'))
        ).toBe(false)
        expect(
            isTerminalSessionNotFoundError(
                new Error("Terminal session 'x' not found")
            )
        ).toBe(true)
        expect(
            isTerminalSessionNotFoundError(new Error('session not found'))
        ).toBe(false)
    })

    it('uses the local value without asking the mesh', async () => {
        const mesh = vi.fn(() => Promise.resolve('remote'))
        await expect(
            Effect.runPromise(
                withMeshFallback(
                    Effect.succeed('local'),
                    mesh,
                    isContainerNotFoundLikeError
                )
            )
        ).resolves.toBe('local')
        expect(mesh).not.toHaveBeenCalled()
    })

    it('asks the mesh when the container is missing, and reports the local error when nobody has it', async () => {
        const missing = Effect.fail(new Error('No such container: c1'))
        await expect(
            Effect.runPromise(
                withMeshFallback(
                    missing,
                    () => Promise.resolve('remote'),
                    isContainerNotFoundLikeError
                )
            )
        ).resolves.toBe('remote')
        await expect(
            Effect.runPromise(
                withMeshFallback(
                    missing,
                    () => Promise.resolve(null),
                    isContainerNotFoundLikeError
                )
            )
        ).rejects.toThrow(/No such container/)
    })

    it('does not ask the mesh for an unrelated failure', async () => {
        const mesh = vi.fn(() => Promise.resolve('remote'))
        await expect(
            Effect.runPromise(
                withMeshFallback(
                    Effect.fail(new Error('boom')),
                    mesh,
                    isContainerNotFoundLikeError
                )
            )
        ).rejects.toThrow('boom')
        expect(mesh).not.toHaveBeenCalled()
    })

    it('takes the first responder, or null', async () => {
        await expect(
            firstResponse(Promise.resolve({ responses: ['a', 'b'] }))
        ).resolves.toBe('a')
        await expect(
            firstResponse(Promise.resolve({ responses: [] }))
        ).resolves.toBeNull()
    })

    it('emits mesh log lines once across polls', async () => {
        const batches = [[entry('a')], [entry('a'), entry('b')]]
        let call = 0

        // Two distinct lines are what the deduper should produce; `Stream.take(2)` stops
        // the poll, and `TestClock` makes the second poll happen without waiting.
        const out = await Effect.runPromise(
            Effect.gen(function* () {
                const fiber = yield* Effect.forkChild(
                    streamMeshLogs(
                        () => Promise.resolve(batches[Math.min(call++, 1)]!),
                        5
                    ).pipe(Stream.take(2), Stream.runCollect)
                )
                yield* TestClock.adjust('5 millis')
                return yield* Fiber.join(fiber)
            }).pipe(Effect.provide(TestClock.layer()))
        )

        expect([...out].map((line) => line.message)).toEqual(['a', 'b'])
    })

    it('emits mesh terminal events in order after the last sequence and completes when closed', async () => {
        const after: number[] = []
        const stream = streamMeshTerminalEvents(
            (afterSequence) => {
                after.push(afterSequence)
                return Promise.resolve({
                    closed: true,
                    events: [
                        { sequence: 2, data: 'second' },
                        { sequence: 1, data: 'first' },
                    ],
                })
            },
            (event) => event.data
        )
        await expect(
            Effect.runPromise(stream.pipe(Stream.runCollect)).then((chunk) => [
                ...chunk,
            ])
        ).resolves.toEqual(['first', 'second'])
        expect(after[0]).toBe(0)
    })
})
