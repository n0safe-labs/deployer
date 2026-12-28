import { Deferred, Duration, Effect, Fiber, PubSub, Schedule, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import type { DockerRuntimeEvent } from '@deployer/contracts-entities'
import type { DockerEngineShape, DockerError } from '@deployer/docker'
import type { CoreEventStreamPoolServiceShape } from '@deployer/shared/core/modules/events/base/index'

import { DockerRuntimeEventsSourceService } from '../events/docker-runtime-events-source/docker-runtime-events-source.service'
import { DockerRuntimeEventsStreamService } from '../events/docker-runtime-events-stream/docker-runtime-events-stream.service'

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

const waitFor = (predicate: () => boolean) =>
    Effect.gen(function* () {
        for (let i = 0; i < 200; i++) {
            if (predicate()) return
            yield* Effect.sleep(Duration.millis(2))
        }
        throw new Error('condition was not met')
    })

/**
 * Fake engine whose every subscription opens one connection gated by a Deferred:
 * resolving the gate emits that connection's event and closes it normally.
 */
const sharedHarness = (
    connections: readonly {
        readonly gate: Deferred.Deferred<void>
        readonly action: string
    }[]
) => {
    let opened = 0
    let closed = 0
    const dockerEngine = {
        events: {
            stream: () =>
                Stream.unwrap(
                    Effect.acquireRelease(
                        Effect.sync(() => {
                            const index = opened
                            opened += 1
                            return index
                        }),
                        () => Effect.sync(() => void (closed += 1))
                    ).pipe(
                        Effect.flatMap((index) => {
                            const connection = connections[index]
                            if (connection === undefined) {
                                return Effect.die(
                                    new Error(
                                        `unexpected engine connection ${String(index)}`
                                    )
                                )
                            }
                            return Effect.succeed(
                                Stream.fromEffect(
                                    Deferred.await(connection.gate).pipe(
                                        Effect.as(
                                            ({
                                                Type: 'container',
                                                Action: connection.action,
                                                Actor: {
                                                    ID: `ctr-${connection.action}`,
                                                    Attributes: {
                                                        name: 'api',
                                                        image: 'repo/app:latest',
                                                    },
                                                },
                                                time: 1_700_000_000,
                                                id: `evt-${connection.action}`,
                                            }) as unknown
                                        )
                                    )
                                )
                            )
                        })
                    )
                ),
        },
    } as unknown as DockerEngineShape
    const source = new DockerRuntimeEventsSourceService(
        dockerEngine,
        {} as CoreEventStreamPoolServiceShape,
        Schedule.spaced(Duration.millis(1))
    )
    const relay = new DockerRuntimeMeshRelayService(source, {
        streamRuntimeEvents: () =>
            Stream.empty as Stream.Stream<DockerRuntimeEvent, DockerError>,
        selfNodeId: () => 'node-a',
    })
    const events = new DockerRuntimeEventsStreamService.live(relay)
    return { relay, events, opened: () => opened, closed: () => closed }
}

describe('DockerRuntimeMeshRelayService event sharing (DL-070)', () => {
    it('opens ONE engine stream for concurrent observeEvents/localEvents subscribers and reconnects', async () => {
        const gate1 = Effect.runSync(Deferred.make<void>())
        const gate2 = Effect.runSync(Deferred.make<void>())
        const { relay, events, opened } = sharedHarness([
            { gate: gate1, action: 'start' },
            { gate: gate2, action: 'die' },
        ])

        const result = await Effect.runPromise(
            Effect.gen(function* () {
                const startedA = yield* Deferred.make<void>()
                const startedB = yield* Deferred.make<void>()
                const fiberA = yield* events.observeEvents().pipe(
                    Stream.onStart(Deferred.succeed(startedA, void 0)),
                    Stream.take(2),
                    Stream.runCollect,
                    Effect.forkChild
                )
                yield* Deferred.await(startedA)
                const fiberB = yield* relay.localEvents().pipe(
                    Stream.onStart(Deferred.succeed(startedB, void 0)),
                    Stream.take(2),
                    Stream.runCollect,
                    Effect.forkChild
                )
                yield* Deferred.await(startedB)
                yield* waitFor(() => opened() === 1)
                yield* Effect.sleep(Duration.millis(5))
                expect(opened()).toBe(1)

                yield* Deferred.succeed(gate1, void 0)
                yield* waitFor(() => opened() === 2)
                yield* Effect.sleep(Duration.millis(5))
                yield* Deferred.succeed(gate2, void 0)

                const a = yield* Fiber.join(fiberA)
                const b = yield* Fiber.join(fiberB)
                return {
                    a: [...a].map((event) => event.action),
                    b: [...b].map((event) => event.action),
                }
            })
        )

        expect(result.a).toEqual(['start', 'die'])
        expect(result.b).toEqual(['start', 'die'])
        expect(opened()).toBe(2)
    })

    it('closes the engine stream when the last subscriber leaves and reopens for a later one', async () => {
        const gate1 = Effect.runSync(Deferred.make<void>())
        const gate2 = Effect.runSync(Deferred.make<void>())
        const { relay, opened, closed } = sharedHarness([
            { gate: gate1, action: 'start' },
            { gate: gate2, action: 'die' },
        ])

        const actions = await Effect.runPromise(
            Effect.gen(function* () {
                const firstStarted = yield* Deferred.make<void>()
                const first = yield* relay.localEvents().pipe(
                    Stream.onStart(Deferred.succeed(firstStarted, void 0)),
                    Stream.take(1),
                    Stream.runCollect,
                    Effect.forkChild
                )
                yield* Deferred.await(firstStarted)
                yield* waitFor(() => opened() === 1)
                yield* Effect.sleep(Duration.millis(5))

                yield* Fiber.interrupt(first)
                yield* waitFor(() => closed() === 1)
                yield* Effect.sleep(Duration.millis(10))
                expect(opened()).toBe(1)

                const secondStarted = yield* Deferred.make<void>()
                const second = yield* relay.localEvents().pipe(
                    Stream.onStart(Deferred.succeed(secondStarted, void 0)),
                    Stream.take(1),
                    Stream.runCollect,
                    Effect.forkChild
                )
                yield* Deferred.await(secondStarted)
                yield* waitFor(() => opened() === 2)
                yield* Effect.sleep(Duration.millis(5))
                yield* Deferred.succeed(gate2, void 0)
                const seen = yield* Fiber.join(second)
                return [...seen].map((event) => event.action)
            })
        )

        expect(actions).toEqual(['die'])
        expect(opened()).toBe(2)
    })
})
