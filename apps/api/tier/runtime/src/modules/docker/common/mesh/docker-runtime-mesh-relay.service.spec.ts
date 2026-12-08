import { Deferred, Effect, Fiber, PubSub, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import type { DockerRuntimeEvent } from '@deployer/contracts-entities'

import { DockerRuntimeMeshRelayService } from './docker-runtime-mesh-relay.service'

const event = (action: string): DockerRuntimeEvent =>
    ({
        source: 'container',
        type: 'container',
        action,
        actorId: 'a',
        actorAttributes: {},
        timestamp: new Date(0).toISOString(),
    }) as never

/** A push source that behaves like the relay's inputs: live, never completes. */
const source = () =>
    Effect.runSync(PubSub.unbounded<DockerRuntimeEvent>({ replay: 1 }))

describe('DockerRuntimeMeshRelayService', () => {
    it("merges this node's events, tagged with its id, with the other nodes' events", async () => {
        const engine = source()
        const peers = source()
        const relay = new DockerRuntimeMeshRelayService(
            { stream: () => Stream.fromPubSub(engine) },
            {
                streamRuntimeEvents: () => Stream.fromPubSub(peers),
                selfNodeId: () => 'node-a',
            }
        )

        // Published BEFORE the stream runs: `replay: 1` is what keeps them for the
        // subscriber, which is the same guarantee the RxJS Subject did not give and the
        // test now depends on deliberately.
        PubSub.publishUnsafe(event('start'))(engine)
        PubSub.publishUnsafe(event('die'))(peers)

        const seen = await Effect.runPromise(
            relay.observeRuntimeEvents().pipe(Stream.take(2), Stream.runCollect)
        )
        const events = [...seen]

        expect(events.map((e) => e.action).sort()).toEqual(['die', 'start'])
        const own = events.find((e) => e.action === 'start')
        expect(own?.actorAttributes).toMatchObject({ meshNodeId: 'node-a' })
    })

    it("serves an event added by hand to the node's own stream", async () => {
        const engine = source()
        const relay = new DockerRuntimeMeshRelayService(
            { stream: () => Stream.fromPubSub(engine) },
            {
                streamRuntimeEvents: () => Stream.empty,
                selfNodeId: () => undefined,
            }
        )

        // `relayRuntimeEvent` is the PUBLIC way an event is announced by hand, and it is
        // synchronous — which is why the PubSub exists rather than the stream being
        // restructured around an async producer. A `PubSub` created WITHOUT `replay`
        // keeps nothing for a subscriber that arrives later, so the read attaches first.
        const started = Effect.runSync(Deferred.make<undefined>())
        const fiber = Effect.runFork(
            relay
                .localEvents()
                .pipe(
                    Stream.onStart(Deferred.succeed(started, undefined)),
                    Stream.take(1),
                    Stream.runCollect
                )
        )
        await Effect.runPromise(Deferred.await(started))
        relay.relayRuntimeEvent(event('scan'))

        const seen = await Effect.runPromise(Fiber.join(fiber))

        expect([...seen].map((e) => e.action)).toEqual(['scan'])
    })
})
