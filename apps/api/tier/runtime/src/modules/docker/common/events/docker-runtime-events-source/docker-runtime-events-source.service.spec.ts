import { Duration, Effect, Schedule, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    DockerUnavailable,
    type DockerEngineShape,
    type DockerError,
} from '@deployer/docker'
import type { CoreEventStreamPoolServiceShape } from '@deployer/shared/core/modules/events/base/index'

import { DockerRuntimeEventsSourceService } from './docker-runtime-events-source.service'

type RawEngineEvent = {
    Type: string
    Action: string
    Actor: { ID: string; Attributes: Record<string, string> }
    time: number
    id: string
}

/** A raw engine event that `mapDockerEvent` turns into a valid container event. */
const engineEvent = (action: string): RawEngineEvent => ({
    Type: 'container',
    Action: action,
    Actor: {
        ID: `ctr-${action}`,
        Attributes: { name: 'api', image: 'repo/app:latest' },
    },
    time: 1_700_000_000,
    id: `evt-${action}`,
})

/**
 * The pool the base class requires, but this source no longer routes through: the
 * service must hand every subscriber its own live engine stream.
 */
const pool: CoreEventStreamPoolServiceShape = {
    observePooledStream: <T, E, R>(
        _key: string,
        factory: () => Stream.Stream<T, E, R>
    ): Stream.Stream<T, E, R> => factory(),
}

/**
 * The service over an engine that hands out the given stream per subscription.
 *
 * Each entry is one subscription to `dockerEngine.events.stream()`, so `opened()`
 * says how many engine connections the service made — exactly the reconnect count.
 */
const serviceWith = (
    subscriptions: readonly (() => Stream.Stream<RawEngineEvent, DockerError>)[]
) => {
    let opened = 0
    const dockerEngine = {
        events: {
            // The engine's real `stream()` is lazy (`Stream.unwrap` over an acquire), so
            // every subscription is a fresh engine connection. `Stream.suspend` gives the
            // fake that same shape — the reconnect is visible as another subscription.
            stream: () =>
                Stream.suspend(() => {
                    const open =
                        subscriptions[
                            Math.min(opened, subscriptions.length - 1)
                        ]
                    opened += 1
                    if (open === undefined) {
                        throw new Error(
                            'the service opened more engine streams than the case provides'
                        )
                    }
                    return open()
                }),
        },
    } as unknown as DockerEngineShape

    const service = new DockerRuntimeEventsSourceService(
        dockerEngine,
        pool,
        // One millisecond keeps the reconnect case deterministic; production uses the
        // bounded exponential default.
        Schedule.spaced(Duration.millis(1))
    )

    return { service, opened: () => opened }
}

describe('DockerRuntimeEventsSourceService', () => {
    it('reopens the engine stream after the daemon closes it normally', async () => {
        // The first subscription emits and ENDS normally, which is what an idle Docker
        // events connection does. The second one is the reopen; both values must arrive.
        const { service, opened } = serviceWith([
            () => Stream.make(engineEvent('start')),
            () => Stream.make(engineEvent('die')),
        ])

        const received = await Effect.runPromise(
            service.stream({}).pipe(Stream.take(2), Stream.runCollect)
        )

        expect([...received].map((event) => event.action)).toEqual([
            'start',
            'die',
        ])
        expect(opened()).toBe(2)
    })

    it('opens a fresh engine connection for every independent subscriber', async () => {
        // Two separate `stream()` calls must not share a cached, possibly finished run:
        // each one subscribes to the engine on its own.
        const { service, opened } = serviceWith([
            () => Stream.make(engineEvent('start')),
            () => Stream.make(engineEvent('die')),
        ])

        const first = await Effect.runPromise(
            service.stream({}).pipe(Stream.take(1), Stream.runCollect)
        )
        const second = await Effect.runPromise(
            service.stream({}).pipe(Stream.take(1), Stream.runCollect)
        )

        expect([...first].map((event) => event.action)).toEqual(['start'])
        expect([...second].map((event) => event.action)).toEqual(['die'])
        expect(opened()).toBe(2)
    })

    it('stops reopening once the subscriber stops pulling', async () => {
        // A normal close makes `Stream.repeat` wait out the backoff; the subscriber then
        // leaves. If the loop outlived it, the second entry would be opened soon after.
        const { service, opened } = serviceWith([
            () => Stream.make(engineEvent('start')),
            () => Stream.make(engineEvent('die')),
        ])

        const received = await Effect.runPromise(
            service.stream({}).pipe(Stream.take(1), Stream.runCollect)
        )
        await Effect.runPromise(Effect.sleep(Duration.millis(20)))

        expect([...received].map((event) => event.action)).toEqual(['start'])
        expect(opened()).toBe(1)
    })

    it('still retries a typed engine failure before reading again', async () => {
        const { service, opened } = serviceWith([
            () =>
                Stream.fail(
                    new DockerUnavailable({ reason: 'engine restarted' })
                ),
            () => Stream.make(engineEvent('start')),
        ])

        const received = await Effect.runPromise(
            service.stream({}).pipe(Stream.take(1), Stream.runCollect)
        )

        expect([...received].map((event) => event.action)).toEqual(['start'])
        expect(opened()).toBe(2)
    })
})
