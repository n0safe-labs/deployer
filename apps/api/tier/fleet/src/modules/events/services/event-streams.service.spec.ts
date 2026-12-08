import { Effect, Fiber, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    CoreEventSyncService,
    type CoreEventSyncServiceShape,
} from '@deployer/shared/core/modules/events/services/core-event-sync.service'

import { EventStreams } from './event-streams.service'

/**
 * The fleet events surface is a thin binding over the shared registry: the stored
 * definitions are read from the repository and a subscription asks the namespace adapter
 * for its stream. These cases pin the forwarding arguments, that a failure stays on the
 * stream (not the request), and that cancelling the subscriber releases the upstream.
 */
const envelope = (sequence: number) => ({
    sequence,
})

function makeStreams(stream: Stream.Stream<{ sequence: number }, unknown>) {
    const streamSync = vi.fn(() => stream)
    const listStreams = vi.fn(() => Effect.succeed({ data: [], meta: {} }))
    const getStreamById = vi.fn(() =>
        Effect.succeed({ id: 'stream-1', isActive: true })
    )
    const sync = {
        streamSync,
        listStreams,
        getStreamById,
    }
    return {
        streams: new EventStreams.live(sync as never),
        sync: sync as never,
        streamSync,
        listStreams,
        getStreamById,
    }
}

/** The controller yields the sync tag for its module context; the spec provides the fake. */
const provided = <A, E>(
    sync: CoreEventSyncServiceShape,
    effect: Effect.Effect<A, E, CoreEventSyncService>
) => effect.pipe(Effect.provideService(CoreEventSyncService, sync))

describe('EventStreams', () => {
    it('forwards the stream id and replay window to the core sync registry', async () => {
        const { streams, sync, streamSync } = makeStreams(
            Stream.make(envelope(1), envelope(2))
        )

        const events = await Effect.runPromise(
            provided(
                sync,
                Effect.flatMap(
                    streams.stream({
                        id: '00000000-0000-4000-8000-000000000001',
                        replay: true,
                        replayLimit: 20,
                    }),
                    Stream.runCollect
                )
            )
        )

        expect([...events].map((event) => event.sequence)).toEqual([1, 2])
        expect(streamSync).toHaveBeenCalledWith({
            id: '00000000-0000-4000-8000-000000000001',
            replay: true,
            replayLimit: 20,
        })
    })

    it('leaves a namespace failure on the stream error channel', async () => {
        const failure = { _tag: 'CoreEventNamespaceUnregistered' }
        const { streams, sync } = makeStreams(Stream.fail(failure))

        const exit = await Effect.runPromise(
            Effect.exit(
                provided(
                    sync,
                    Effect.flatMap(
                        streams.stream({
                            id: 'stream-1',
                            replay: false,
                        }),
                        Stream.runDrain
                    )
                )
            )
        )

        expect(exit._tag).toBe('Failure')
        if (exit._tag === 'Failure') {
            expect(exit.cause.toString()).toContain(
                'CoreEventNamespaceUnregistered'
            )
        }
    })

    it('releases the upstream when the subscriber cancels', async () => {
        const finalized = vi.fn()
        const { streams, sync } = makeStreams(
            Stream.never.pipe(Stream.ensuring(Effect.sync(() => finalized())))
        )

        const fiber = Effect.runFork(
            provided(
                sync,
                Effect.flatMap(
                    streams.stream({ id: 'stream-1', replay: false }),
                    Stream.runDrain
                )
            )
        )
        await new Promise((resolve) => setTimeout(resolve, 10))
        await Effect.runPromise(Fiber.interrupt(fiber))

        expect(finalized).toHaveBeenCalled()
    })
})
