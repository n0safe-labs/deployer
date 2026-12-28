import { Effect, PubSub, Stream } from 'effect'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { HealthStreamController } from '@deployer/shared/server/health/health.module'
import type { HealthRegistry } from '@deployer/shared/server/health/health-registry.service'
import type { HealthSnapshot } from '@deployer/shared/server/health/types'

import { healthSnapshot } from '../testing/health.fixtures'

/** The controller only reads `changes`; a PubSub with one element of replay is what the registry uses. */
function registryWithChanges(): {
    registry: HealthRegistry['Service']
    publish: (snapshot: HealthSnapshot) => void
} {
    const changes = Effect.runSync(
        PubSub.unbounded<HealthSnapshot>({ replay: 1 })
    )
    return {
        registry: {
            changes: Stream.fromPubSub(changes),
        } as unknown as HealthRegistry['Service'],
        publish: (snapshot) => {
            PubSub.publishUnsafe(snapshot)(changes)
        },
    }
}

type StreamEvent = { data: HealthSnapshot | { heartbeat: true } }

/**
 * `GET /health/stream` — the SSE endpoint this service serves.
 *
 * The controller lives in `@deployer/shared/server` because every service serves it; the spec
 * lives here because the health app is where the endpoint is actually wired, and the behaviour it
 * pins is the contract a browser relies on: one snapshot on subscribe, then transitions, with a
 * heartbeat only after an idle interval.
 */
describe('HealthStreamController', () => {
    beforeEach(() => {
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    function collect(controller: HealthStreamController) {
        const events: StreamEvent[] = []
        const subscription = controller
            .stream()
            .subscribe((event) => events.push(event))
        return { events, subscription }
    }

    /** The observable's first pull resolves through the Effect runtime, not through a timer. */
    const flush = () => vi.advanceTimersByTimeAsync(0)

    it('emits the current snapshot exactly once, as the first event', async () => {
        const { registry, publish } = registryWithChanges()
        const snapshot = healthSnapshot()
        publish(snapshot)

        const { events, subscription } = collect(
            new HealthStreamController(registry)
        )
        await flush()

        // A late subscriber gets the replayed snapshot immediately — once, not once per
        // upstream branch (the duplicate first emit this endpoint used to send).
        expect(events).toEqual([{ data: snapshot }])
        subscription.unsubscribe()
    })

    it('sends no heartbeat before the 15 s interval, then one per interval', async () => {
        const { registry } = registryWithChanges()
        const { events, subscription } = collect(
            new HealthStreamController(registry)
        )

        await vi.advanceTimersByTimeAsync(14_999)
        expect(events.some((event) => 'heartbeat' in event.data)).toBe(false)

        await vi.advanceTimersByTimeAsync(1)
        expect(
            events.filter((event) => 'heartbeat' in event.data)
        ).toHaveLength(1)

        await vi.advanceTimersByTimeAsync(15_001)
        expect(
            events.filter((event) => 'heartbeat' in event.data)
        ).toHaveLength(2)

        subscription.unsubscribe()
    })

    it('emits a transition after the snapshot and before the next heartbeat', async () => {
        const { registry, publish } = registryWithChanges()
        publish(healthSnapshot())

        const { events, subscription } = collect(
            new HealthStreamController(registry)
        )
        await flush()

        const down = healthSnapshot({ status: 'down' })
        publish(down)
        await flush()

        await vi.advanceTimersByTimeAsync(15_000)

        expect(events.map((event) => event.data)).toEqual([
            healthSnapshot(),
            down,
            { heartbeat: true },
        ])
        subscription.unsubscribe()
    })
})
