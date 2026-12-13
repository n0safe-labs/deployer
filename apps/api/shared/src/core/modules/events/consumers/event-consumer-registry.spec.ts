import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type { CoreDomainEventEnvelope } from '@deployer/contracts-entities'

import {
    EventConsumerAlreadyRegistered,
    EventConsumerFailed,
    EventConsumerRegistry,
} from './event-consumer-registry'

const event: CoreDomainEventEnvelope = {
    eventId: '11111111-1111-4111-8111-111111111111',
    aggregateType: 'deployment',
    aggregateId: 'dep-1',
    eventType: 'deployment.failed',
    version: '1',
    occurredAt: new Date().toISOString(),
    payload: { deploymentId: 'dep-1' },
}

describe('EventConsumerRegistry', () => {
    it('delivers an event to every registered consumer, in name order', async () => {
        const registry = new EventConsumerRegistry.live()
        const seen: string[] = []

        await Effect.runPromise(
            Effect.gen(function* () {
                yield* registry.register({
                    name: 'audit',
                    handle: () => Effect.sync(() => seen.push('audit')),
                })
                yield* registry.register({
                    name: 'notify',
                    handle: () => Effect.sync(() => seen.push('notify')),
                })
                yield* registry.publish(event)
            })
        )

        expect(registry.names).toEqual(['audit', 'notify'])
        expect(seen).toEqual(['audit', 'notify'])
    })

    it('refuses a second consumer with the same name', async () => {
        const registry = new EventConsumerRegistry.live()

        const error = await Effect.runPromise(
            Effect.gen(function* () {
                yield* registry.register({
                    name: 'notify',
                    handle: () => Effect.void,
                })
                yield* registry.register({
                    name: 'notify',
                    handle: () => Effect.void,
                })
            }).pipe(Effect.flip)
        )

        expect(error).toBeInstanceOf(EventConsumerAlreadyRegistered)
        expect(error._tag).toBe('EventConsumerAlreadyRegistered')
    })

    it('fails the publish when a consumer fails, naming it', async () => {
        const registry = new EventConsumerRegistry.live()
        await Effect.runPromise(
            registry.register({
                name: 'notify',
                handle: () => Effect.fail(new Error('smtp down')),
            })
        )

        const error = await Effect.runPromise(
            registry.publish(event).pipe(Effect.flip)
        )

        expect(error).toBeInstanceOf(EventConsumerFailed)
        expect(error.consumer).toBe('notify')
    })

    it('delivers to one named consumer, with the failure reason attached', async () => {
        const registry = new EventConsumerRegistry.live()
        const seen: string[] = []
        await Effect.runPromise(
            registry.register({
                name: 'audit',
                handle: () => Effect.sync(() => seen.push('audit')),
            })
        )
        await Effect.runPromise(
            registry.register({
                name: 'notify',
                handle: () => Effect.fail(new Error('smtp down')),
            })
        )

        expect(registry.has('audit')).toBe(true)
        expect(registry.has('missing')).toBe(false)

        await Effect.runPromise(registry.handleOne('audit', event))
        expect(seen).toEqual(['audit'])

        const failure = await Effect.runPromise(
            registry.handleOne('notify', event).pipe(Effect.flip)
        )
        expect(failure).toBeInstanceOf(EventConsumerFailed)
        // The catch-up writes this into a dead letter, so the cause must survive the typed error.
        expect(failure.reason).toContain('smtp down')

        const unknown = await Effect.runPromise(
            registry.handleOne('missing', event).pipe(Effect.flip)
        )
        expect(unknown).toBeInstanceOf(EventConsumerFailed)
        expect(unknown.reason).toBe('consumer_not_registered')
    })
})
