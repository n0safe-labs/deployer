import { Deferred, Effect, Fiber, PubSub, Stream } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { dockerContainerRuntimeEventSchema } from '@deployer/contracts-entities'

import { DockerRuntimeEventsStreamService } from './docker-runtime-events-stream.service'

describe('DockerRuntimeEventsStreamService', () => {
    it('forwards every relayed runtime event and traces the first ones', async () => {
        // A PubSub stands in for the relay: the service consumes whatever the relay
        // publishes, and `replay: 1` is what makes an event published before the
        // subscription visible to it — the same shape the real relay has.
        const relay = Effect.runSync(
            PubSub.unbounded<
                ReturnType<typeof dockerContainerRuntimeEventSchema.parse>
            >({ replay: 1 })
        )
        const observeRuntimeEvents = vi.fn(() => Stream.fromPubSub(relay))

        const service = new DockerRuntimeEventsStreamService.live({
            observeRuntimeEvents,
        })

        const event = dockerContainerRuntimeEventSchema.parse({
            type: 'docker_event',
            source: 'container',
            action: 'create',
            actorId: 'ctr-stream-1',
            actorAttributes: {
                meshNodeId: 'node-local',
            },
            scope: null,
            from: null,
            eventId: 'evt-stream-1',
            nodeId: null,
            timestamp: '2026-04-17T10:00:00.000Z',
            timestampNano: null,
            raw: {},
            payload: {
                containerId: 'ctr-stream-1',
                containerName: 'api',
                image: 'repo/app:latest',
                exitCode: null,
                signal: null,
            },
        })

        // The read starts FIRST and the event is published into the live stream: a
        // PubSub delivers to subscribers that already exist, which is how the relay feeds
        // this service in production. `onStart` is the attach signal, `take(1)` the end.
        const started = Effect.runSync(Deferred.make<undefined>())
        const fiber = Effect.runFork(
            service
                .observeEvents()
                .pipe(
                    Stream.onStart(Deferred.succeed(started, undefined)),
                    Stream.take(1),
                    Stream.runCollect
                )
        )
        await Effect.runPromise(Deferred.await(started))
        PubSub.publishUnsafe(event)(relay)

        const received = await Effect.runPromise(Fiber.join(fiber))

        expect(observeRuntimeEvents).toHaveBeenCalledTimes(1)
        expect([...received].map((e) => e.action)).toEqual(['create'])
    })
})
